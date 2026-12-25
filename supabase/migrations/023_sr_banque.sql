-- Liaison bancaire du carnet (Enable Banking, lecture seule).
-- Les virements reçus arrivent dans sr_operations avec une PROPOSITION de
-- rapprochement ; sr_reglements n'est écrit que par sr_valide_operation().

create table public.sr_banque_connexion (
  id boolean primary key default true check (id),
  statut text not null default 'non_reliee'
    check (statut in ('non_reliee', 'active', 'compte_a_choisir', 'a_renouveler')),
  session_id text,
  compte_uid text,
  compte_hash text,
  comptes jsonb not null default '[]',
  valide_jusqu timestamptz,
  etat_empreinte text,
  etat_expire timestamptz,
  lien_autorisation text,
  derniere_synchro timestamptz,
  derniere_erreur text
);
-- RLS sans policy : seul le serveur lit cette table.
alter table public.sr_banque_connexion enable row level security;
revoke all on public.sr_banque_connexion from anon, authenticated;
insert into public.sr_banque_connexion default values;

create table public.sr_operations (
  id uuid primary key default gen_random_uuid(),
  ref_externe text not null unique,
  date_operation date not null,
  montant numeric(12, 2) not null check (montant > 0),
  payeur text,
  libelle text,
  contrat_ids uuid[] not null default '{}',
  periode text not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  statut text not null default 'a_verifier'
    check (statut in ('propose', 'a_verifier', 'valide', 'ignore')),
  motif text,
  created_at timestamptz not null default now(),
  valide_le timestamptz
);
create index idx_sr_operations_statut on public.sr_operations (statut, date_operation);
alter table public.sr_operations enable row level security;
create policy sr_operations_staff_select on public.sr_operations for select using (public.is_staff());
create policy sr_operations_staff_update on public.sr_operations for update using (public.is_staff()) with check (public.is_staff());
revoke all on public.sr_operations from anon;

-- Payeurs déjà validés : « le conjoint de X paie pour X ».
create table public.sr_payeurs (
  cle text not null,
  contrat_id uuid not null references public.sr_contrats (id) on delete cascade,
  primary key (cle, contrat_id)
);
alter table public.sr_payeurs enable row level security;
create policy sr_payeurs_staff on public.sr_payeurs for all using (public.is_staff()) with check (public.is_staff());
revoke all on public.sr_payeurs from anon;

-- Même normalisation que clePayeur() dans rapprochement.ts.
create function public.sr_cle_payeur(p text) returns text
language sql immutable set search_path = '' as $$
  select coalesce(string_agg(m, ' ' order by m collate "C"), '') from (
    select distinct m from regexp_split_to_table(
      upper(regexp_replace(normalize(coalesce(p, ''), NFD), '[\u0300-\u036f]', '', 'g')), '[^A-Z0-9]+') m
    where length(m) > 1 and m not in ('M','MR','MME','MLLE','MONSIEUR','MADAME','OU','ET','DE','DU','LA','LE','LES',
      'DES','SARL','SAS','SASU','EURL','SCI','SA','EI','STE','SOCIETE')
  ) s
$$;

-- Seul chemin d'écriture vers le carnet. Droits de l'appelant (RLS s'applique).
create function public.sr_valide_operation(p_operation uuid, p_contrats uuid[] default null, p_periode text default null)
returns void language plpgsql set search_path = '' as $$
declare
  o public.sr_operations;
  v_ids uuid[];
  v_periode text;
  v_total integer;
  v_nb integer;
  c record;
  v_montant integer;
begin
  select * into o from public.sr_operations where id = p_operation for update;
  if not found then raise exception 'Opération introuvable'; end if;
  if o.statut in ('valide', 'ignore') then raise exception 'Opération déjà traitée'; end if;
  v_ids := coalesce(p_contrats, o.contrat_ids);
  v_periode := coalesce(p_periode, o.periode);

  select count(*), sum(loyer_mensuel_eur) into v_nb, v_total from public.sr_contrats where id = any (v_ids);
  if v_nb = 0 or v_nb <> cardinality(v_ids) then raise exception 'Contrat introuvable'; end if;
  if v_nb > 1 and v_total <> o.montant then
    raise exception 'Le montant ne couvre pas exactement les loyers des contrats choisis';
  end if;

  for c in select id, loyer_mensuel_eur as loyer from public.sr_contrats where id = any (v_ids) loop
    v_montant := case when v_nb = 1 then round(o.montant) else c.loyer end;
    insert into public.sr_reglements (contrat_id, periode, statut, montant_encaisse_eur, date_encaissement, moyen)
    values (c.id, v_periode, case when v_montant >= c.loyer then 'paye' else 'partiel' end, v_montant, o.date_operation, 'virement')
    on conflict (contrat_id, periode) do update
      set statut = excluded.statut, montant_encaisse_eur = excluded.montant_encaisse_eur,
          date_encaissement = excluded.date_encaissement, moyen = excluded.moyen, updated_at = now()
      where public.sr_reglements.statut in ('attendu', 'facture', 'retard');
    if not found then raise exception 'Ce mois est déjà pointé pour ce contrat'; end if;
  end loop;

  if public.sr_cle_payeur(o.payeur) <> '' then
    insert into public.sr_payeurs (cle, contrat_id)
    select public.sr_cle_payeur(o.payeur), unnest(v_ids) on conflict do nothing;
  end if;
  update public.sr_operations
    set statut = 'valide', contrat_ids = v_ids, periode = v_periode, valide_le = now() where id = o.id;
end $$;
revoke all on function public.sr_valide_operation(uuid, uuid[], text) from public, anon;
grant execute on function public.sr_valide_operation(uuid, uuid[], text) to authenticated, service_role;

-- Secret de déclenchement, créé dans la base et jamais affiché.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'sr_banque_secret');

create function public.sr_banque_secret_valide(p_secret text) returns boolean
language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'sr_banque_secret' and decrypted_secret = p_secret)
$$;
revoke all on function public.sr_banque_secret_valide(text) from public, anon, authenticated;
grant execute on function public.sr_banque_secret_valide(text) to service_role;

create extension if not exists pg_net;
create extension if not exists pg_cron;

create function public.sr_banque_declenche(p_action text) returns bigint
language sql security definer set search_path = '' as $$
  select net.http_post(
    url := 'https://hesuunwaputjlvyensfx.supabase.co/functions/v1/enablebanking-retour',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-lgbox-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'sr_banque_secret')),
    body := jsonb_build_object('action', p_action),
    timeout_milliseconds := 60000)
$$;
revoke all on function public.sr_banque_declenche(text) from public, anon, authenticated;

-- 5 h 17 UTC : 6 h 17 l'hiver, 7 h 17 l'été.
select cron.schedule('sr-banque-synchro', '17 5 * * *', $$select public.sr_banque_declenche('synchroniser')$$);
