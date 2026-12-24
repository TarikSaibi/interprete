import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@/index.css";
import App from "@/App";
// Après les styles de l'appli : remappage de la palette en mode sombre
import "@/theme-dark.css";
import { registerServiceWorker } from "@/lib/swRegistration";
import { startThemeSync } from "@/lib/theme";

// Mode « Système » : suit le thème de l'OS sur toutes les pages (écouteur unique, idempotent)
startThemeSync();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const root = ReactDOM.createRoot(document.getElementById("root"));
root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);

// PWA : service worker en production uniquement (jamais avec `npm start`)
registerServiceWorker();
