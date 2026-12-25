-- Soldes du compte relié, relevés à chaque synchronisation.
alter table public.sr_banque_connexion add column if not exists soldes jsonb;
