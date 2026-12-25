// Disponibilité d'un box : trois états, et non deux.
//
// Le carnet n'en connaissait que deux — un box avait un contrat, ou n'en avait
// pas, et on appelait « libre » le second cas. C'est faux, et massivement :
// 25 box du site n'ont aucun contrat rattaché pendant que 25 contrats n'ont
// aucun box. Ce sont les mêmes locataires, pas encore rapprochés. L'exploitant
// sait, lui, que deux box seulement sont réellement vides.
//
// L'absence de contrat ne prouve donc rien. Il faut un troisième état, et
// quelqu'un pour affirmer la disponibilité.

export type EtatBox =
  /** Un contrat court, et on sait qui l'occupe. */
  | "loue"
  /** Vide aujourd'hui, mais déjà promis : un bail commence le mois prochain. */
  | "reserve"
  /** Aucun contrat rattaché, mais rien ne dit que le box soit vide. */
  | "occupant_inconnu"
  /** Confirmé disponible à la location. */
  | "libre"
  /** Gardé par l'exploitant : ni loué, ni à louer, ni à attribuer. */
  | "perso";

export const LIBELLE_ETAT_BOX: Record<EtatBox, string> = {
  loue: "Loué",
  reserve: "Réservé",
  occupant_inconnu: "À identifier",
  libre: "Libre",
  perso: "À votre usage",
};

/**
 * Le plein sarcelle dit « loué ». Ce qui demande un geste s'en détache : le
 * blanc à bord tireté attend un nom, le rouge clair est à louer.
 */
export const COULEUR_ETAT_BOX: Record<EtatBox, string> = {
  loue: "var(--primary)",
  reserve: "var(--suivi-violet)",
  occupant_inconnu: "var(--suivi-orange)",
  libre: "var(--suivi-rouge)",
  perso: "var(--suivi-gris)",
};

/** Couleur du numéro écrit dans la case, lisible sur son remplissage. */
export const ENCRE_ETAT_BOX: Record<EtatBox, string> = {
  loue: "#ffffff",
  reserve: "#43298a",
  occupant_inconnu: "#93360f",
  libre: "#7d2410",
  perso: "var(--foreground)",
};

/**
 * Remplissage de la case sur le plan, qui n'est pas toujours la couleur
 * d'identité : un box vide se remplit de rouge **clair**, pour se voir de loin
 * sans que son numéro devienne illisible.
 */
export const FOND_ETAT_BOX: Record<EtatBox, string> = {
  loue: "var(--primary)",
  reserve: "#e4ddf6",
  occupant_inconnu: "#ffffff",
  libre: "var(--suivi-rouge-clair)",
  perso: "#c5cfd0",
};

/**
 * L'ordre compte : **le drapeau l'emporte sur le contrat**.
 *
 * Le contraire a été essayé et il est faux. Un locataire peut avoir vidé les
 * lieux tout en ayant réglé le mois entamé : le box est à relouer dès
 * aujourd'hui, alors que son bail court encore jusqu'au 30. C'est le cas du
 * 4C, rendu en septembre et payé jusqu'au bout.
 *
 * Le drapeau est une constatation — quelqu'un a ouvert la porte et vu la case
 * vide. La date de fin n'est qu'une prévision. Entre les deux, on croit ce qui
 * a été vu.
 *
 * Le loyer ne s'en trouve pas perdu : les règlements pendent au contrat, pas
 * au box. Un box déclaré vide et payé jusqu'à l'échéance reste pointé, encaissé
 * et compté dans les totaux du mois.
 */
export function etatBox(box: {
  occupe: boolean;
  libre: boolean;
  reserve?: boolean;
  perso?: boolean;
}): EtatBox {
  if (box.perso && !box.occupe) return "perso";
  // La réservation passe avant tout le reste : une case vide ce mois-ci mais
  // promise au 1er du mois prochain ne doit être proposée à personne. C'est
  // la seule information que le rouge ferait perdre, et la plus coûteuse.
  if (box.reserve && !box.occupe) return "reserve";
  if (box.libre) return "libre";
  return box.occupe ? "loue" : "occupant_inconnu";
}

/**
 * Ce qui est réellement proposable à la location. Sert au taux d'occupation :
 * compter les « occupant inconnu » parmi les disponibles donnerait un centre
 * à moitié vide alors qu'il est plein.
 */
export function estALouer(box: { occupe: boolean; libre: boolean; reserve?: boolean }): boolean {
  return etatBox(box) === "libre";
}

export type ComptesDisponibilite = {
  loues: number;
  reserves: number;
  occupantInconnu: number;
  libres: number;
  perso: number;
  total: number;
  /** Part réellement occupée, « occupant inconnu » et réservés compris. */
  tauxOccupation: number;
};

export function compteDisponibilite(
  boxes: Array<{ occupe: boolean; libre: boolean; reserve?: boolean; perso?: boolean }>
): ComptesDisponibilite {
  let loues = 0;
  let reserves = 0;
  let occupantInconnu = 0;
  let libres = 0;
  let perso = 0;

  for (const box of boxes) {
    const etat = etatBox(box);
    if (etat === "loue") loues += 1;
    else if (etat === "reserve") reserves += 1;
    else if (etat === "libre") libres += 1;
    else if (etat === "perso") perso += 1;
    else occupantInconnu += 1;
  }

  const total = boxes.length;
  return {
    loues,
    reserves,
    occupantInconnu,
    libres,
    perso,
    total,
    tauxOccupation: total === 0 ? 0 : Math.round(((total - libres) / total) * 100),
  };
}

/**
 * Un contrat rattaché à un box, réduit à ce qui décide de l'occupation.
 * `valeur` porte ce que l'appelant veut retrouver : un nom, un identifiant.
 */
export type ContratRattache<T> = {
  box_id: string | null;
  date_debut: string | null;
  date_fin: string | null;
  valeur: T;
};

/**
 * Qui occupe chaque box **aujourd'hui**.
 *
 * Le plan retenait jusqu'ici le premier contrat venu, sans regarder ses dates.
 * Un bail résilié gardait donc sa case en vert : le 6 RDJ, rendu fin août,
 * s'affichait encore loué à son ancienne locataire pendant que la barre des
 * totaux le comptait, elle, parmi les box vides. Deux écrans, deux réponses.
 *
 * Les dates sont des `AAAA-MM-JJ` de largeur fixe : la comparaison de chaînes
 * suffit, et une borne absente n'exclut jamais — un contrat sans date de début
 * court depuis toujours, sans date de fin il court encore.
 *
 * Quand plusieurs contrats se disputent un box — le partant et l'arrivant du
 * même mois — c'est le plus récemment commencé qui l'emporte.
 */
export function occupantsParBox<T>(
  contrats: ContratRattache<T>[],
  aujourdHui: string
): Map<string, T> {
  const retenu = new Map<string, { debut: string; valeur: T }>();

  for (const c of contrats) {
    if (!c.box_id) continue;
    if (c.date_debut && c.date_debut > aujourdHui) continue;
    if (c.date_fin && c.date_fin < aujourdHui) continue;

    // Une date de début absente se classe avant toutes les autres, sans jamais
    // écarter le contrat : elle le rend seulement moins prioritaire qu'un bail
    // dont on connaît le commencement.
    const debut = c.date_debut ?? "";
    const precedent = retenu.get(c.box_id);
    if (!precedent || debut >= precedent.debut) {
      retenu.set(c.box_id, { debut, valeur: c.valeur });
    }
  }

  return new Map([...retenu].map(([boxId, { valeur }]) => [boxId, valeur]));
}
