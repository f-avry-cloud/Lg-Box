-- Part des loyers dus restée impayée, mesurée sur le carnet depuis octobre
-- 2026 (douze mois au plus). Le mois en cours ne compte qu'à partir du 10.
-- Source unique du point mort : l'application et le widget lisent ce taux.
create or replace function public.sr_taux_impaye() returns numeric
language sql stable set search_path = '' as $$
with j as (
  select (now() at time zone 'Europe/Paris')::date as jour
), p as (
  select to_char(g, 'YYYY-MM') as periode
  from j, generate_series(
    greatest('2026-10-01'::timestamp, date_trunc('month', jour::timestamp) - interval '11 months'),
    date_trunc('month', jour::timestamp) - case when extract(day from jour) >= 10 then interval '0' else interval '1 month' end,
    interval '1 month') g
), du as (
  select c.loyer_mensuel_eur as loyer,
    case r.statut when 'paye' then 0
      when 'partiel' then greatest(c.loyer_mensuel_eur - r.montant_encaisse_eur, 0)
      else c.loyer_mensuel_eur end as reste
  from p
  join public.sr_contrats c
    on (c.date_debut is null or to_char(c.date_debut, 'YYYY-MM') <= p.periode)
   and (c.date_fin is null or to_char(c.date_fin, 'YYYY-MM') >= p.periode)
  left join public.sr_reglements r on r.contrat_id = c.id and r.periode = p.periode
)
select coalesce(round(sum(reste)::numeric / nullif(sum(loyer), 0), 4), 0) from du
$$;
revoke all on function public.sr_taux_impaye() from public, anon;
grant execute on function public.sr_taux_impaye() to authenticated, service_role;
