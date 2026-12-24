-- 006 : garde-fou serveur sur les montants des missions (trigger missions_guard_amounts)
-- À exécuter dans Supabase > SQL Editor (en une fois). Idempotent.
--
-- !!! TESTER D'ABORD : lancer le bloc « Vérification préalable » (en bas, en commentaire) AVANT la migration,
-- !!! puis le bloc « Tests après migration » (transaction annulée par ROLLBACK : rien n'est modifié).
--
-- Contexte : la migration 005 permet à l'utilisatrice de MODIFIER une mission (fonction voulue, conservée).
-- Ce trigger ne bloque que les montants incohérents, ou réécrits alors que la saisie n'a pas changé.
--
-- Format RÉEL envoyé par le front (frontend/src/lib/caCalculator.js + missionsApi.js, create ET update) :
--   - interprétariat (mission_type 'hourly') : breakdown = 1 entrée par heure facturée (heure commencée due),
--       { label, clockLabel, regimeLabel, rate } ; hours_count = nombre d'entrées ;
--       amount = somme des rate arrondie à 2 décimales ; le repas N'EST PAS dans amount (colonne meal_amount, 0 ou 20 €) ;
--   - traduction écrite (mission_type 'pages') : 1 seule entrée, rate = amount = pages × tarif arrondi à 2 décimales ;
--       meal_amount = 0, pas d'horaires (contrainte missions_type_consistency de 004) ;
--   - modification « client / notes » : seules ces colonnes sont envoyées -> montants inchangés -> aucun contrôle ;
--   - modification « recalcul » (date, horaires, type, pages ou repas changés) : ligne complète recalculée.
--
-- Règles :
--   INSERT : la ligne doit être cohérente (voir « cohérence »).
--   UPDATE :
--     - amount, breakdown, meal_amount, hours_count, pages_count et mission_type tous inchangés -> accepté sans
--       contrôle (les lignes anciennes, saisies avec un autre format ou barème, restent modifiables : client, notes,
--       date ou horaires sans effet sur le montant) ;
--     - amount ou breakdown modifiés alors que la saisie (mission_date, mission_type, start_time, end_time,
--       hours_count, pages_count, meal_amount) est entièrement inchangée -> REFUS (réécriture du montant) ;
--     - sinon : la nouvelle ligne doit être cohérente.
--   Cohérence : breakdown = tableau non vide d'objets dont « rate » est un nombre >= 0 ;
--               amount = round(somme des rate, 2) ;
--               nombre d'entrées = hours_count (horaire) ou 1 (pages).
--   (Plafonds montant / repas / longueurs : contraintes de la migration 004, inchangées.)
--
-- Refus : errcode 42501, message préfixé « missions_guard: » -> traduit en français par le front
-- (frontend/src/lib/errors.js) : « Enregistrement refusé : le montant ne correspond pas à la saisie… ».
-- Fonction NON security definer (aucun accès à d'autres tables), search_path figé, EXECUTE révoqué
-- (un trigger s'exécute sans droit EXECUTE pour l'utilisateur).

begin;

create or replace function public.missions_guard_amounts()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_entries  integer;
  v_invalid  integer;
  v_sum      numeric;
  v_expected integer;
begin
  if tg_op = 'UPDATE' then
    -- Montants et quantités inchangés : rien à vérifier (client / notes, ou date / horaires sans effet sur le CA)
    if new.amount      is not distinct from old.amount
       and new.breakdown   is not distinct from old.breakdown
       and new.meal_amount is not distinct from old.meal_amount
       and new.hours_count is not distinct from old.hours_count
       and new.pages_count is not distinct from old.pages_count
       and new.mission_type is not distinct from old.mission_type then
      return new;
    end if;

    -- Montant réécrit sans aucun changement de saisie : refus
    if (new.amount is distinct from old.amount or new.breakdown is distinct from old.breakdown)
       and new.mission_date is not distinct from old.mission_date
       and new.mission_type is not distinct from old.mission_type
       and new.start_time   is not distinct from old.start_time
       and new.end_time     is not distinct from old.end_time
       and new.hours_count  is not distinct from old.hours_count
       and new.pages_count  is not distinct from old.pages_count
       and new.meal_amount  is not distinct from old.meal_amount then
      raise exception 'missions_guard: montant modifié sans changement de la saisie'
        using errcode = '42501',
              hint = 'Le montant d''une mission est figé : modifier la date, les horaires, le type, les pages ou le repas pour le recalculer.';
    end if;
  end if;

  -- Cohérence de la ligne (INSERT, ou UPDATE qui change montants / quantités)
  if new.breakdown is null or pg_catalog.jsonb_typeof(new.breakdown) <> 'array' then
    raise exception 'missions_guard: détail du calcul (breakdown) absent ou invalide' using errcode = '42501';
  end if;

  select pg_catalog.count(*)::integer,
         pg_catalog.count(*) filter (
           where pg_catalog.jsonb_typeof(e) <> 'object'
              or pg_catalog.jsonb_typeof(e -> 'rate') is distinct from 'number'
         )::integer
    into v_entries, v_invalid
    from pg_catalog.jsonb_array_elements(new.breakdown) as t(e);

  if v_entries = 0 or v_invalid > 0 then
    raise exception 'missions_guard: détail du calcul (breakdown) invalide' using errcode = '42501';
  end if;

  select pg_catalog.sum((e ->> 'rate')::numeric)
    into v_sum
    from pg_catalog.jsonb_array_elements(new.breakdown) as t(e);

  if exists (
    select 1 from pg_catalog.jsonb_array_elements(new.breakdown) as t(e) where (e ->> 'rate')::numeric < 0
  ) then
    raise exception 'missions_guard: tarif négatif dans le détail du calcul' using errcode = '42501';
  end if;

  v_expected := case when new.mission_type = 'pages' then 1 else new.hours_count end;
  if v_expected is null or v_entries <> v_expected then
    raise exception 'missions_guard: nombre de lignes du détail (%) différent de la quantité facturée (%)', v_entries, v_expected
      using errcode = '42501';
  end if;

  if new.amount is distinct from pg_catalog.round(v_sum, 2) then
    raise exception 'missions_guard: montant (%) différent de la somme du détail (%)', new.amount, pg_catalog.round(v_sum, 2)
      using errcode = '42501';
  end if;

  return new;
end;
$$;

revoke all on function public.missions_guard_amounts() from public, anon, authenticated;

drop trigger if exists missions_guard_amounts on public.missions;
create trigger missions_guard_amounts
  before insert or update on public.missions
  for each row execute function public.missions_guard_amounts();

commit;

-- ============================================================================================================
-- Vérification préalable (lecture seule, à lancer AVANT la migration) : missions existantes qui ne respectent
-- pas la règle de cohérence. Elles ne sont PAS bloquées tant que leurs montants ne changent pas ; les lister
-- permet de savoir à quoi s'attendre si l'une d'elles est recalculée.
--
--   select m.id, m.mission_date, m.mission_type, m.hours_count, m.pages_count, m.amount,
--          jsonb_array_length(m.breakdown) as entries,
--          (select round(sum((e ->> 'rate')::numeric), 2) from jsonb_array_elements(m.breakdown) e) as breakdown_sum
--   from public.missions m
--   where jsonb_typeof(m.breakdown) <> 'array'
--      or jsonb_array_length(m.breakdown) <> case when m.mission_type = 'pages' then 1 else m.hours_count end
--      or m.amount is distinct from
--         (select round(sum((e ->> 'rate')::numeric), 2) from jsonb_array_elements(m.breakdown) e);
--
-- ============================================================================================================
-- Tests après migration (tout est annulé par le ROLLBACK final ; chaque refus attendu est intercepté) :
--
--   begin;
--   do $t$
--   declare
--     uid uuid := (select id from auth.users order by created_at limit 1);
--     mid uuid;
--   begin
--     -- 1. Insertion cohérente (2 h en semaine : 65 + 46,50 = 111,50) : acceptée
--     insert into public.missions (user_id, mission_date, start_time, end_time, hours_count, amount, meal_amount, breakdown)
--     values (uid, '2026-01-05', '09:00', '10:30', 2, 111.50, 20,
--             '[{"label":"1ère heure","rate":65},{"label":"Heure suivante n°2","rate":46.5}]')
--     returning id into mid;
--     raise notice 'OK 1 : insertion cohérente acceptée';
--
--     -- 2. Client / notes seuls : acceptés
--     update public.missions set client = 'Test', notes = 'Test' where id = mid;
--     raise notice 'OK 2 : modification client / notes acceptée';
--
--     -- 3. Montant réécrit sans changement de saisie : refusé
--     begin
--       update public.missions set amount = 500, breakdown = '[{"rate":250},{"rate":250}]' where id = mid;
--       raise exception 'ÉCHEC 3 : réécriture acceptée';
--     exception when insufficient_privilege then raise notice 'OK 3 : %', sqlerrm;
--     end;
--
--     -- 4. Montant incohérent avec le détail : refusé
--     begin
--       update public.missions set mission_date = '2026-01-06', amount = 999 where id = mid;
--       raise exception 'ÉCHEC 4 : montant incohérent accepté';
--     exception when insufficient_privilege then raise notice 'OK 4 : %', sqlerrm;
--     end;
--
--     -- 5. Recalcul légitime (nouvelle date un samedi, 2 h : 76,80 + 58 = 134,80, sans repas) : accepté
--     update public.missions set mission_date = '2026-01-10', meal_amount = 0, amount = 134.80,
--            breakdown = '[{"rate":76.8},{"rate":58}]' where id = mid;
--     raise notice 'OK 5 : recalcul cohérent accepté';
--
--     -- 6. Passage en traduction écrite (3 pages × 38,50 = 115,50) : accepté
--     update public.missions set mission_type = 'pages', pages_count = 3, start_time = null, end_time = null,
--            hours_count = null, meal_amount = 0, amount = 115.50, breakdown = '[{"rate":115.5}]' where id = mid;
--     raise notice 'OK 6 : traduction écrite acceptée';
--
--     -- 7. Nombre d'entrées incohérent (2 entrées pour une traduction) : refusé
--     begin
--       update public.missions set pages_count = 4, amount = 154, breakdown = '[{"rate":77},{"rate":77}]' where id = mid;
--       raise exception 'ÉCHEC 7 : détail incohérent accepté';
--     exception when insufficient_privilege then raise notice 'OK 7 : %', sqlerrm;
--     end;
--   end;
--   $t$;
--   rollback;
--
-- Retour arrière (si besoin) :
--   drop trigger if exists missions_guard_amounts on public.missions;
--   drop function if exists public.missions_guard_amounts();
-- ============================================================================================================
