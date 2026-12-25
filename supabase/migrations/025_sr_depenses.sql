-- Dépenses du compte de la société, lues par la liaison bancaire.
-- Table à part de sr_operations : les encaissements se rapprochent d'un loyer,
-- les dépenses d'un justificatif. Rien ici ne touche au carnet ni aux charges.
create table public.sr_depenses (
  id uuid primary key default gen_random_uuid(),
  ref_externe text not null unique,
  date_operation date not null,
  montant numeric(12, 2) not null check (montant > 0),
  libelle text,
  categorie text,
  statut text not null default 'a_classer' check (statut in ('a_classer', 'classe', 'ignore')),
  justificatif_url text,
  created_at timestamptz not null default now()
);
create index idx_sr_depenses_date on public.sr_depenses (date_operation);
alter table public.sr_depenses enable row level security;
create policy sr_depenses_staff_select on public.sr_depenses for select using (public.is_staff());
create policy sr_depenses_staff_update on public.sr_depenses for update using (public.is_staff()) with check (public.is_staff());
revoke all on public.sr_depenses from anon;
