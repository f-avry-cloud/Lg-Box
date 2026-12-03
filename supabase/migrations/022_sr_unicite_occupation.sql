-- Un box ne porte qu'un locataire à la fois — garanti par la base.
--
-- La règle existait déjà, mais seulement dans les actions serveur : chacune
-- relisait les autres contrats du box avant d'écrire. Trois chemins la
-- vérifiaient, un quatrième l'aurait oubliée, et rien ne protégeait une
-- correction faite à la main ou depuis le back-office. Une règle d'intégrité
-- qui dépend de la discipline de l'appelant n'est pas une garantie.
--
-- Elle descend donc dans le schéma. Les intervalles se recouvrent au sens
-- `[]` — bornes incluses —, parce que deux baux dont l'un finit le jour où
-- l'autre commence occupent bien le même box ce jour-là.
--
-- Les bornes nulles ne sont pas des trous : un contrat sans date de début
-- court depuis toujours, sans date de fin il court encore. Les traduire en
-- `-infinity` / `infinity` est ce qui rend la contrainte juste pour les sept
-- contrats repris sans date d'entrée.
--
-- Vérifié avant pose sur les données du site : aucun chevauchement sur tout
-- l'historique, box 7 compris — cinq box portent ce numéro, un par bâtiment,
-- et c'est `box_id` qui les distingue, jamais le numéro.

create extension if not exists btree_gist;

alter table sr_contrats
  drop constraint if exists sr_contrats_box_sans_chevauchement;

alter table sr_contrats
  add constraint sr_contrats_box_sans_chevauchement
  exclude using gist (
    box_id with =,
    daterange(
      coalesce(date_debut, '-infinity'::date),
      coalesce(date_fin, 'infinity'::date),
      '[]'
    ) with &&
  )
  where (box_id is not null);

comment on constraint sr_contrats_box_sans_chevauchement on sr_contrats is
  'Deux contrats ne peuvent occuper le même box sur des périodes qui se recouvrent. Un contrat sans box n''entre pas dans la contrainte : il attend justement son rattachement.';
