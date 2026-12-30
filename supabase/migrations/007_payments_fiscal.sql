-- 007 : encaissements des missions (date + mode de paiement) et réglages fiscaux (déclaration URSSAF)
-- À exécuter dans Supabase > SQL Editor (en une fois). Idempotent.
-- Prérequis : migrations 001 à 006 exécutées.
--
-- !!! Après la migration, lancer le bloc « Tests après migration » (en bas, en commentaire) :
-- !!! transaction annulée par ROLLBACK, rien n'est modifié.
--
-- Contexte : l'utilisatrice est auto-entrepreneur ; le CA à déclarer à l'URSSAF est celui ENCAISSÉ
-- (date de paiement), pas celui de la date de mission. Chorus Pro paie par lots, dans un ordre imprévisible :
-- chaque mission reçoit donc une date d'encaissement et un mode de paiement, saisis à la réception du virement.
--
-- 1. missions.paid_at (date) / missions.payment_method (texte) :
--      - les deux sont NULL (non payée) ou les deux sont renseignés (payée) ;
--      - payment_method ∈ ('virement', 'cheque', 'especes', 'autre') ; paid_at >= 2000-01-01 ;
--      - droit UPDATE accordé sur ces 2 colonnes seulement (la policy « missions_update_own » de 005,
--        propriétaire uniquement, s'applique) ;
--      - le trigger missions_guard_amounts (006) laisse passer un UPDATE qui ne touche que ces colonnes
--        (montants et quantités inchangés -> aucun contrôle) : amount / breakdown / meal_amount restent FIGÉS.
--    Index (user_id, paid_at) : livre des recettes par période d'encaissement, encours (paid_at IS NULL).
--
-- 2. Table fiscal_settings (1 ligne par utilisateur) : périodicité de déclaration, taux de cotisations,
--    ACRE, versement libératoire, prise en compte des repas. AUCUN taux par défaut : NULL tant que
--    l'utilisatrice ne l'a pas saisi (les taux changent, ils se lisent sur autoentrepreneur.urssaf.fr).
--    RLS : lecture / création / modification par le propriétaire uniquement ; pas de suppression via l'API
--    (la ligne disparaît avec le compte : on delete cascade). anon : aucun droit.

begin;

-- ---------------------------------------------------------------------------------------------------------
-- 1. Encaissement des missions
-- ---------------------------------------------------------------------------------------------------------
alter table public.missions
  add column if not exists paid_at        date,
  add column if not exists payment_method text;

alter table public.missions drop constraint if exists missions_payment_method_check;
alter table public.missions add constraint missions_payment_method_check
  check (payment_method is null or payment_method in ('virement', 'cheque', 'especes', 'autre'));

-- Payée <=> date ET mode renseignés
alter table public.missions drop constraint if exists missions_payment_consistency;
alter table public.missions add constraint missions_payment_consistency
  check ((paid_at is null) = (payment_method is null));

alter table public.missions drop constraint if exists missions_paid_at_min;
alter table public.missions add constraint missions_paid_at_min
  check (paid_at is null or paid_at >= date '2000-01-01');

create index if not exists missions_user_paid_idx on public.missions (user_id, paid_at);

-- S'ajoute aux colonnes accordées par 005 (anon : toujours aucun droit)
grant update (paid_at, payment_method) on public.missions to authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Réglages fiscaux
-- ---------------------------------------------------------------------------------------------------------
create table if not exists public.fiscal_settings (
  user_id           uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  periodicity       text not null default 'quarterly',
  contribution_rate numeric(6, 3),             -- en %, ex. 24.6 ; NULL = non saisi (pas d'estimation)
  acre_start        date,
  acre_end          date,
  acre_reduction    numeric(6, 3),             -- en %, réduction appliquée au taux pendant l'ACRE
  vl_enabled        boolean not null default false,
  vl_rate           numeric(6, 3),             -- en %, versement libératoire de l'impôt sur le revenu
  include_meals     boolean not null default true,
  updated_at        timestamptz not null default now()
);

alter table public.fiscal_settings drop constraint if exists fiscal_settings_periodicity_check;
alter table public.fiscal_settings add constraint fiscal_settings_periodicity_check
  check (periodicity in ('quarterly', 'monthly'));

alter table public.fiscal_settings drop constraint if exists fiscal_settings_rates_check;
alter table public.fiscal_settings add constraint fiscal_settings_rates_check check (
  (contribution_rate is null or contribution_rate between 0 and 100)
  and (acre_reduction is null or acre_reduction between 0 and 100)
  and (vl_rate is null or vl_rate between 0 and 100)
);

alter table public.fiscal_settings drop constraint if exists fiscal_settings_acre_range;
alter table public.fiscal_settings add constraint fiscal_settings_acre_range check (
  (acre_start is null or acre_start >= date '2000-01-01')
  and (acre_end is null or acre_end >= date '2000-01-01')
  and (acre_start is null or acre_end is null or acre_end >= acre_start)
);

-- updated_at automatique (fonction de 001)
drop trigger if exists fiscal_settings_set_updated_at on public.fiscal_settings;
create trigger fiscal_settings_set_updated_at
  before update on public.fiscal_settings
  for each row execute function public.set_updated_at();

alter table public.fiscal_settings enable row level security;

-- Droits : anon aucun ; authenticated lecture / création / modification (pas de suppression)
revoke all on public.fiscal_settings from anon, authenticated;
grant select, insert, update on public.fiscal_settings to authenticated;

drop policy if exists "fiscal_settings_select_own" on public.fiscal_settings;
create policy "fiscal_settings_select_own" on public.fiscal_settings
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "fiscal_settings_insert_own" on public.fiscal_settings;
create policy "fiscal_settings_insert_own" on public.fiscal_settings
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "fiscal_settings_update_own" on public.fiscal_settings;
create policy "fiscal_settings_update_own" on public.fiscal_settings
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

commit;

-- ============================================================================================================
-- Tests après migration (tout est annulé par le ROLLBACK final ; chaque refus attendu est intercepté).
-- Les tests s'exécutent avec le rôle « authenticated » et le premier compte de auth.users (RLS active).
-- Résultat attendu : uniquement des « OK n » dans l'onglet des messages (NOTICE), aucun « ÉCHEC ».
--
--   begin;
--   select set_config('test.uid', (select id::text from auth.users order by created_at limit 1), true);
--   select set_config('request.jwt.claims',
--     json_build_object('sub', current_setting('test.uid'), 'role', 'authenticated')::text, true);
--   set local role authenticated;
--   do $t$
--   declare
--     uid uuid := current_setting('test.uid')::uuid;
--     mid uuid;
--     n   integer;
--   begin
--     -- 1. Mission de test (2 h : 65 + 46,50 = 111,50, repas 20) : non payée à la création
--     insert into public.missions (mission_date, start_time, end_time, hours_count, amount, meal_amount, breakdown)
--     values ('2026-01-05', '09:00', '10:30', 2, 111.50, 20,
--             '[{"label":"1ère heure","rate":65},{"label":"Heure suivante n°2","rate":46.5}]')
--     returning id into mid;
--     if (select paid_at from public.missions where id = mid) is not null then raise exception 'ÉCHEC 1'; end if;
--     raise notice 'OK 1 : mission créée, non payée';
--
--     -- 2. Marquage payée (seules paid_at / payment_method) : accepté par la RLS ET par le trigger 006
--     update public.missions set paid_at = '2026-03-10', payment_method = 'virement' where id = mid;
--     get diagnostics n = row_count;
--     if n <> 1 or (select amount from public.missions where id = mid) <> 111.50 then raise exception 'ÉCHEC 2'; end if;
--     raise notice 'OK 2 : mission marquée payée, montant inchangé';
--
--     -- 3. Date sans mode (ou mode sans date) : refusé
--     begin
--       update public.missions set payment_method = null where id = mid;
--       raise exception 'ÉCHEC 3 : incohérence acceptée';
--     exception when check_violation then raise notice 'OK 3 : %', sqlerrm;
--     end;
--
--     -- 4. Mode inconnu : refusé
--     begin
--       update public.missions set payment_method = 'bitcoin' where id = mid;
--       raise exception 'ÉCHEC 4 : mode inconnu accepté';
--     exception when check_violation then raise notice 'OK 4 : %', sqlerrm;
--     end;
--
--     -- 5. Date antérieure à 2000 : refusée
--     begin
--       update public.missions set paid_at = '1999-12-31' where id = mid;
--       raise exception 'ÉCHEC 5 : date 1999 acceptée';
--     exception when check_violation then raise notice 'OK 5 : %', sqlerrm;
--     end;
--
--     -- 6. Montant réécrit en même temps que le paiement : toujours refusé par le trigger 006
--     begin
--       update public.missions set paid_at = '2026-03-11', amount = 500 where id = mid;
--       raise exception 'ÉCHEC 6 : réécriture du montant acceptée';
--     exception when insufficient_privilege then raise notice 'OK 6 : %', sqlerrm;
--     end;
--
--     -- 7. Retour à « non payée » : accepté
--     update public.missions set paid_at = null, payment_method = null where id = mid;
--     raise notice 'OK 7 : mission repassée non payée';
--
--     -- 8. Réglages fiscaux : création puis modification de SA ligne (aucun taux par défaut)
--     if exists (select 1 from information_schema.columns where table_schema = 'public'
--                and table_name = 'fiscal_settings' and column_name = 'contribution_rate'
--                and column_default is not null) then
--       raise exception 'ÉCHEC 8 : taux par défaut défini';
--     end if;
--     insert into public.fiscal_settings (user_id) values (uid) on conflict (user_id) do nothing;
--     update public.fiscal_settings set contribution_rate = 24.6, include_meals = false where user_id = uid;
--     get diagnostics n = row_count;
--     if n <> 1 then raise exception 'ÉCHEC 8 : réglages non modifiés'; end if;
--     raise notice 'OK 8 : réglages enregistrés (aucun taux par défaut)';
--
--     -- 9. Ligne d'un autre utilisateur : refusée par la RLS
--     begin
--       insert into public.fiscal_settings (user_id) values (gen_random_uuid());
--       raise exception 'ÉCHEC 9 : ligne étrangère acceptée';
--     exception when insufficient_privilege then raise notice 'OK 9 : %', sqlerrm;
--     end;
--
--     -- 10. Taux hors plage / ACRE incohérente : refusés
--     begin
--       update public.fiscal_settings set contribution_rate = 120 where user_id = uid;
--       raise exception 'ÉCHEC 10a : taux 120 %% accepté';
--     exception when check_violation then raise notice 'OK 10a : %', sqlerrm;
--     end;
--     begin
--       update public.fiscal_settings set acre_start = '2026-06-01', acre_end = '2026-01-01' where user_id = uid;
--       raise exception 'ÉCHEC 10b : ACRE fin < début acceptée';
--     exception when check_violation then raise notice 'OK 10b : %', sqlerrm;
--     end;
--
--     -- 11. Suppression via l'API : refusée (aucun droit DELETE)
--     begin
--       delete from public.fiscal_settings where user_id = uid;
--       raise exception 'ÉCHEC 11 : suppression acceptée';
--     exception when insufficient_privilege then raise notice 'OK 11 : %', sqlerrm;
--     end;
--   end;
--   $t$;
--   rollback;
--
-- Retour arrière (si besoin ; supprime les dates d'encaissement et les réglages saisis) :
--   begin;
--   drop table if exists public.fiscal_settings;
--   drop index if exists public.missions_user_paid_idx;
--   alter table public.missions drop constraint if exists missions_payment_method_check;
--   alter table public.missions drop constraint if exists missions_payment_consistency;
--   alter table public.missions drop constraint if exists missions_paid_at_min;
--   alter table public.missions drop column if exists paid_at, drop column if exists payment_method;
--   commit;
-- ============================================================================================================
