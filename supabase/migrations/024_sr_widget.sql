-- Chiffres du widget de suivi (lecture seule, un appel par jour).
-- Point mort : combien de box peuvent se vider avant que les loyers des
-- contrats en cours ne couvrent plus les charges du mois.
--   box_moyen   : si les box qui partent sont au loyer moyen
--   box_prudent : si les loyers les plus élevés partent en premier
-- Un loyer du mois en cours n'est « en retard » qu'à partir du 10.
create function public.sr_widget_donnees() returns jsonb
language sql stable set search_path = '' as $$
with j as (
  select (now() at time zone 'Europe/Paris')::date as jour
), m as (
  select to_char(jour, 'YYYY-MM') as mois, extract(day from jour) >= 10 as echu from j
), en_cours as (
  select c.id, l.nom, c.loyer_mensuel_eur as loyer, r.statut, r.montant_encaisse_eur as encaisse
  from public.sr_contrats c
  join public.sr_locataires l on l.id = c.locataire_id
  cross join m
  left join public.sr_reglements r on r.contrat_id = c.id and r.periode = m.mois
  where (c.date_debut is null or to_char(c.date_debut, 'YYYY-MM') <= m.mois)
    and (c.date_fin is null or to_char(c.date_fin, 'YYYY-MM') >= m.mois)
), loyers as (
  select count(*) as dus, coalesce(sum(loyer), 0) as attendu,
    count(*) filter (where statut = 'paye') as payes,
    -- « payé » avec un montant nul vaut loyer entier ; le surplus ne compense pas un impayé
    coalesce(sum(case when statut = 'paye' then loyer when statut = 'partiel' then least(encaisse, loyer) else 0 end), 0) as percu
  from en_cours
), charges as (
  select coalesce(sum(montant_eur), 0) as total from public.sr_charges, m
  -- une charge ponctuelle ne revient pas : elle n'entre pas dans le point mort
  where recurrente and m.mois >= periode_debut and (periode_fin is null or m.mois <= periode_fin)
), departs as (
  select sum(loyer) over (order by loyer desc, id rows unbounded preceding) as perdu from en_cours
), impayes as (
  select l.id as locataire, l.nom, p.periode,
    c.loyer_mensuel_eur - case when r.statut = 'partiel' then least(r.montant_encaisse_eur, c.loyer_mensuel_eur) else 0 end as reste
  from public.sr_contrats c
  join public.sr_locataires l on l.id = c.locataire_id
  cross join m
  cross join lateral (
    select to_char(g, 'YYYY-MM') as periode
    from generate_series('2026-10-01'::timestamp, (m.mois || '-01')::timestamp, interval '1 month') g
  ) p
  left join public.sr_reglements r on r.contrat_id = c.id and r.periode = p.periode
  where (c.date_debut is null or to_char(c.date_debut, 'YYYY-MM') <= p.periode)
    and (c.date_fin is null or to_char(c.date_fin, 'YYYY-MM') >= p.periode)
    and (r.statut is null or r.statut <> 'paye')
    and (p.periode < m.mois or m.echu or r.statut = 'retard')
), retards as (
  select locataire, nom, min(periode) as debut, max(periode) as fin, count(distinct periode) as nb, sum(reste) as montant
  from impayes where reste > 0 group by locataire, nom
)
select jsonb_build_object(
  'mois', m.mois,
  'payes', loyers.payes, 'dus', loyers.dus,
  'percu', loyers.percu, 'attendu', loyers.attendu,
  'charges', charges.total,
  'boxMoyen', case when loyers.attendu > charges.total
    then floor((loyers.attendu - charges.total) / (loyers.attendu::numeric / loyers.dus)) else 0 end,
  'boxPrudent', (select count(*) from departs where loyers.attendu - perdu >= charges.total),
  'totalRetard', coalesce((select sum(montant) from retards), 0),
  'nbRetards', (select count(*) from retards),
  'retards', coalesce((select jsonb_agg(jsonb_build_object('fiche', locataire, 'nom', left(nom, 40), 'debut', debut, 'fin', fin, 'nb', nb, 'montant', montant)
      order by montant desc, nom) from (select * from retards order by montant desc, nom limit 20) x), '[]'::jsonb)
) from m, loyers, charges
$$;
revoke all on function public.sr_widget_donnees() from public, anon, authenticated;
