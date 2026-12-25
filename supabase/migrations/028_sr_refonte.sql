-- Refonte de l'application : box gardé par l'exploitant, et lecture par
-- l'équipe des chiffres du mois et de l'état de la liaison bancaire.
alter table public.sr_box add column if not exists usage_propre boolean not null default false;
comment on column public.sr_box.usage_propre is 'Gardé par l''exploitant : ni loué, ni à louer, ni à attribuer.';
update public.sr_box set usage_propre = true where batiment = 'Bât I' and numero = 'Atelier';

grant execute on function public.sr_widget_donnees() to authenticated;

create or replace function public.sr_banque_etat() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('statut', statut, 'derniere_synchro', derniere_synchro, 'valide_jusqu', valide_jusqu)
  from public.sr_banque_connexion where public.is_staff()
$$;
revoke all on function public.sr_banque_etat() from public, anon;
grant execute on function public.sr_banque_etat() to authenticated;
