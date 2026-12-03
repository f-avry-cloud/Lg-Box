-- Disponibilité d'un box : trois états, et non deux.
--
-- Appliquée directement en base le 23/09/2026, reprise ici pour que le
-- dossier des migrations décrive l'état réel du schéma. Sans elle, un dépôt
-- fraîchement installé n'aurait pas la colonne.
--
-- Le défaut est **faux** : un box sans contrat n'est pas pour autant vide.
-- Vingt-cinq box du site étaient dans ce cas, occupés par des locataires pas
-- encore rapprochés ; les annoncer libres revenait à proposer à la location
-- des box déjà pris. Il faut donc quelqu'un pour affirmer la disponibilité.

alter table sr_box add column if not exists libre boolean not null default false;

comment on column sr_box.libre is
  'Confirmé disponible à la location. Faux par défaut : un box sans contrat est présumé occupé par un locataire non encore rapproché.';

create index if not exists sr_box_libre_idx on sr_box (libre) where libre;
