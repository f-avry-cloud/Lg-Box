-- Trésorerie sur l'accueil : soldes relevés et passage de l'échéance du prêt.
create or replace function public.sr_banque_etat() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'statut', statut, 'derniere_synchro', derniere_synchro, 'valide_jusqu', valide_jusqu, 'soldes', soldes,
    'pret_passe', exists (
      select 1 from public.sr_depenses
      where libelle like 'ECHEANCE PRET%'
        and date_trunc('month', date_operation::timestamp) = date_trunc('month', now() at time zone 'Europe/Paris')))
  from public.sr_banque_connexion where public.is_staff()
$$;

-- Dépôt d'une facture reçue par mail. Un ticket vaut pour une dépense, une
-- seule fois, trente minutes ; seule son empreinte est conservée.
create table public.sr_depots (
  empreinte text primary key,
  depense_id uuid not null references public.sr_depenses (id) on delete cascade,
  expire timestamptz not null default now() + interval '30 minutes',
  utilise_le timestamptz
);
alter table public.sr_depots enable row level security;
revoke all on public.sr_depots from anon, authenticated;

create function public.sr_depot_ticket(p_depense uuid) returns text
language plpgsql set search_path = '' as $$
declare v text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not exists (select 1 from public.sr_depenses where id = p_depense and justificatif_url is null) then
    raise exception 'Dépense introuvable ou déjà justifiée';
  end if;
  insert into public.sr_depots (empreinte, depense_id)
  values (encode(extensions.digest(v, 'sha256'), 'hex'), p_depense);
  return v;
end $$;
revoke all on function public.sr_depot_ticket(uuid) from public, anon, authenticated;
