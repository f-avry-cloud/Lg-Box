-- Factures mensuelles envoyées par mail le 1er du mois.
-- Le montant suit le loyer du contrat ; un contrat terminé n'est plus facturé.
create table public.sr_factures_modeles (
  id uuid primary key default gen_random_uuid(),
  contrat_id uuid references public.sr_contrats (id) on delete set null,
  code text not null unique check (code ~ '^[A-Z]+$'),
  prochain_numero int not null check (prochain_numero > 0),
  client jsonb not null,
  designation text not null,
  destinataires text[] not null check (cardinality(destinataires) between 1 and 5),
  texte text not null,
  premiere_periode text not null check (premiere_periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  actif boolean not null default true
);

create table public.sr_factures (
  id uuid primary key default gen_random_uuid(),
  modele_id uuid not null references public.sr_factures_modeles (id),
  periode text not null check (periode ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  numero text not null,
  contenu jsonb not null,
  essai boolean not null default false,
  statut text not null default 'a_envoyer'
    check (statut in ('a_envoyer', 'en_cours', 'envoyee', 'a_verifier', 'essai_ok')),
  ticket text unique,
  expire timestamptz,
  detail text,
  cree_le timestamptz not null default now(),
  maj_le timestamptz not null default now()
);
create unique index sr_factures_mois on public.sr_factures (modele_id, periode) where not essai;
create unique index sr_factures_numero on public.sr_factures (numero) where not essai;

alter table public.sr_factures_modeles enable row level security;
alter table public.sr_factures enable row level security;
revoke all on public.sr_factures_modeles, public.sr_factures from anon, authenticated;
grant select on public.sr_factures_modeles to authenticated;
grant select (id, modele_id, periode, numero, contenu, essai, statut, detail, cree_le, maj_le) on public.sr_factures to authenticated;
create policy sr_factures_modeles_staff on public.sr_factures_modeles for select to authenticated using ((select public.is_staff()));
create policy sr_factures_staff on public.sr_factures for select to authenticated using ((select public.is_staff()));

-- Prépare les factures du mois puis remet à la messagerie un ticket à usage
-- unique par facture non partie. Un essai contrôle tout sans rien envoyer.
create function public.sr_factures_lancer(p_essai boolean default false) returns int
language plpgsql set search_path = '' as $$
declare
  v_periode text := to_char(now() at time zone 'Europe/Paris', 'YYYY-MM');
  m record; f record; v_ticket text; v_nb int := 0;
begin
  for m in
    select o.*, c.loyer_mensuel_eur as montant
    from public.sr_factures_modeles o join public.sr_contrats c on c.id = o.contrat_id
    where o.actif and c.loyer_mensuel_eur > 0
      and (p_essai or (v_periode >= o.premiere_periode
        and (c.date_fin is null or c.date_fin >= to_date(v_periode, 'YYYY-MM'))
        and not exists (select 1 from public.sr_factures x where x.modele_id = o.id and x.periode = v_periode and not x.essai)))
    for update of o
  loop
    insert into public.sr_factures (modele_id, periode, numero, essai, contenu)
    values (m.id, case when p_essai then m.premiere_periode else v_periode end,
      'LGBOX/' || m.code || lpad(m.prochain_numero::text, 2, '0'), p_essai,
      jsonb_build_object('client', m.client, 'designation', m.designation, 'montant', m.montant,
        'destinataires', m.destinataires, 'texte', m.texte));
    if not p_essai then
      update public.sr_factures_modeles set prochain_numero = prochain_numero + 1 where id = m.id;
    end if;
  end loop;

  -- Une demande restée sans réponse a pu partir : elle n'est jamais relancée seule.
  update public.sr_factures set statut = 'a_verifier', detail = 'Envoi interrompu : vérifier les mails envoyés', maj_le = now()
  where statut = 'en_cours' and maj_le < now() - interval '10 minutes';

  for f in
    select id from public.sr_factures
    where statut = 'a_envoyer' and essai = p_essai and (p_essai or periode = v_periode)
      and (expire is null or expire < now())
    for update
  loop
    v_ticket := encode(extensions.gen_random_bytes(24), 'hex');
    update public.sr_factures
    set ticket = encode(extensions.digest(v_ticket, 'sha256'), 'hex'), expire = now() + interval '15 minutes', maj_le = now()
    where id = f.id;
    perform net.http_post(
      url := 'https://mcp-mail.vercel.app/api/factures',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-ticket', v_ticket),
      body := '{}'::jsonb, timeout_milliseconds := 60000);
    v_nb := v_nb + 1;
  end loop;
  return v_nb;
end $$;
revoke all on function public.sr_factures_lancer(boolean) from public, anon, authenticated;

-- Appelées par la messagerie : sans ticket valable, elles ne disent et ne font rien.
create function public.sr_facture_prendre(p_ticket text) returns jsonb
language sql security definer set search_path = '' as $$
  update public.sr_factures set statut = 'en_cours', maj_le = now()
  where ticket = encode(extensions.digest(p_ticket, 'sha256'), 'hex') and statut = 'a_envoyer' and expire > now()
  returning contenu || jsonb_build_object('numero', numero, 'periode', periode, 'essai', essai)
$$;

create function public.sr_facture_resultat(p_ticket text, p_statut text, p_detail text default null) returns boolean
language sql security definer set search_path = '' as $$
  with maj as (
    update public.sr_factures
    set statut = p_statut, detail = left(p_detail, 300), maj_le = now(), ticket = null, expire = null
    where ticket = encode(extensions.digest(p_ticket, 'sha256'), 'hex') and statut = 'en_cours'
      and p_statut in ('a_envoyer', 'envoyee', 'a_verifier', 'essai_ok')
      and (p_statut = 'essai_ok') <= essai and (p_statut = 'envoyee') <= (not essai)
    returning 1)
  select exists (select 1 from maj)
$$;
revoke all on function public.sr_facture_prendre(text), public.sr_facture_resultat(text, text, text) from public, authenticated;
grant execute on function public.sr_facture_prendre(text), public.sr_facture_resultat(text, text, text) to anon;
