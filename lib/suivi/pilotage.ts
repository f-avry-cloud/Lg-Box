// Les chiffres de pilotage du centre : ceux qu'on regarde pour décider, et
// non pour pointer.
//
// Le tableau de bord disait déjà où en est le mois. Il ne disait pas de quelle
// marge on dispose, ni ce qui va se libérer. Fonctions pures, testables sans
// base : elles ne font qu'arithmétique sur des nombres déjà rassemblés.

/**
 * Loyer mensuel moyen des contrats en cours.
 *
 * C'est la perte qu'entraîne, en moyenne, un box qui se vide — donc l'unité
 * dans laquelle se compte la marge. Arrondi à l'euro : la précision au
 * centime donnerait une fausse idée d'exactitude sur une moyenne.
 */
export function loyerMoyen(loyers: number[]): number {
  if (loyers.length === 0) return 0;
  return Math.round(loyers.reduce((somme, l) => somme + l, 0) / loyers.length);
}

/**
 * Les deux prudences du calcul de marge, explicites plutôt qu'enfouies.
 *
 * `abattement` : tout ce qui est dû ne rentre pas. Retards, impayés, départs
 * non annoncés — en retirer une part d'avance évite de bâtir une marge de
 * sécurité sur un encaissement parfait, qui n'arrive jamais.
 *
 * `chargesPlancher` : les charges saisies sont une photographie, pas un
 * engagement. Retenir un plancher met à l'abri de ce qui n'est pas encore
 * dans l'onglet Charges. Quand les charges réelles le dépassent, ce sont
 * elles qui comptent : la prudence ne joue que dans un sens.
 */
export type Prudence = {
  /** Part des loyers retirée d'avance, entre 0 et 1. */
  abattement: number;
  /** Charges mensuelles retenues au minimum, en euros. */
  chargesPlancher: number;
};

/** Sans prudence : la marge brute, telle que les contrats la donnent. */
export const PRUDENCE_NULLE: Prudence = { abattement: 0, chargesPlancher: 0 };

/**
 * La règle d'exploitation : au plus près du réel. L'abattement est la part des
 * loyers dus effectivement restée impayée (`sr_taux_impaye`), et les charges
 * sont celles saisies, sans plancher.
 *
 * L'impôt sur les sociétés n'y figure pas : au point mort, le résultat de 2026
 * et 2027 est absorbé par les frais d'acquisition. À revoir pour 2028.
 */
export function prudenceReelle(tauxImpaye: number): Prudence {
  return { abattement: Math.min(1, Math.max(0, tauxImpaye)), chargesPlancher: 0 };
}

export type MargeMensuelle = {
  /** Loyers dus au mois, abattement déduit — ce qu'on s'attend à encaisser. */
  caEncaissable: number;
  /** Charges effectivement retenues : les saisies, ou le plancher. */
  chargesRetenues: number;
  /** CA encaissable moins charges retenues. Peut être négatif. */
  marge: number;
  /** Loyer moyen d'un box occupé, l'unité de la bascule. */
  loyerMoyen: number;
  /**
   * Nombre de box qui peuvent se vider avant que la marge passe sous zéro.
   * `null` quand la question n'a pas de sens : aucune charge retenue, ou
   * aucun contrat pour calculer une moyenne.
   */
  boxAvantDeficit: number | null;
  /** Déjà sous l'eau : la question n'est plus combien, mais de combien. */
  deficitaire: boolean;
};

/**
 * De combien de box peut-on se passer avant de perdre de l'argent ?
 *
 * La base est le **loyer dû**, non l'encaissé du mois : un mois à moitié
 * pointé donnerait une marge famélique et un seuil alarmiste, alors que rien
 * n'a changé dans la structure. C'est un indicateur de structure, pas de
 * trésorerie — le cash-flow du mois, lui, répond à l'autre question.
 *
 * Mais le loyer dû brut est lui-même optimiste : il suppose que tout rentre,
 * et que personne ne part sans prévenir. D'où l'abattement, et le plancher de
 * charges. Une marge de sécurité calculée sans eux n'est pas une marge de
 * sécurité : c'est le meilleur des cas.
 *
 * Le compte est celui des box qu'on peut perdre **en restant à l'équilibre** :
 * à 1 374 € de marge et 135 € de loyer moyen, dix départs laissent encore
 * 24 €, le onzième fait basculer.
 */
export function margeMensuelle(
  loyersDus: number[],
  chargesDuMois: number,
  prudence: Prudence = PRUDENCE_NULLE
): MargeMensuelle {
  const moyen = loyerMoyen(loyersDus);
  const brut = loyersDus.reduce((somme, l) => somme + l, 0);

  const caEncaissable = Math.round(brut * (1 - prudence.abattement));
  const chargesRetenues = Math.max(chargesDuMois, prudence.chargesPlancher);
  const marge = caEncaissable - chargesRetenues;

  const base = { caEncaissable, chargesRetenues, marge, loyerMoyen: moyen };

  if (chargesRetenues <= 0 || moyen <= 0) {
    return { ...base, boxAvantDeficit: null, deficitaire: marge < 0 };
  }

  if (marge < 0) return { ...base, boxAvantDeficit: 0, deficitaire: true };

  return { ...base, boxAvantDeficit: Math.floor(marge / moyen), deficitaire: false };
}

/** Un box qui ne rapporte pas, ou cessera de rapporter. */
export type ABrelouer = {
  /**
   * Mois à partir duquel le box ne rapporte plus. `null` quand il est déjà
   * vide — le manque à gagner a commencé, il n'est pas à venir.
   */
  disponibleLe: string | null;
  /** Identifiant du box. C'est lui qui identifie, jamais le numéro. */
  boxId: string;
  /** Numéro affiché, qui n'est unique qu'au sein d'un bâtiment. */
  box: string;
  batiment: string | null;
  /** Le partant. Null pour un box déjà vide, que personne n'occupe. */
  locataire: string | null;
  /**
   * Ce qu'on peut en réclamer à la relocation : le tarif de référence du box
   * s'il est renseigné, sinon le loyer que paie l'occupant sortant. Faute des
   * deux, `null` — et il faudra le fixer à la main.
   */
  tarif: number | null;
  /** Vrai quand le tarif vient du loyer en cours, faute de tarif de référence. */
  tarifHerite: boolean;
  /**
   * Un bail est déjà signé pour la suite. La ligne reste affichée — le box ne
   * rapporte rien aujourd'hui — mais son tarif sort du manque à gagner : il
   * est déjà regagné.
   */
  reserve: boolean;
};

export type EntreeDepart = {
  /** Dernier jour du bail. */
  dateFin: string;
  /** Un départ sans box ne dit rien d'une vacance : il sera écarté. */
  boxId: string | null;
  box: string | null;
  batiment: string | null;
  locataire: string;
  loyer: number;
  tarifIndicatif: number | null;
};

export type EntreeVide = {
  boxId: string;
  box: string;
  batiment: string | null;
  tarifIndicatif: number | null;
  /** Un bail commence plus tard sur ce box. */
  reserve?: boolean;
};

/** Un bail quelconque, pour savoir si un box est repris après un départ. */
export type Couverture = {
  boxId: string;
  /** Mois de début, « AAAA-MM ». Null = depuis toujours. */
  debut: string | null;
  /** Mois de fin, « AAAA-MM ». Null = sans échéance. */
  fin: string | null;
};

/**
 * Ce box est-il couvert par un bail au mois donné ?
 *
 * Le rapprochement se fait sur l'identifiant, **jamais sur le numéro** : cinq
 * box du site portent le n° 7, un par bâtiment. Comparer les numéros faisait
 * couvrir le 7 du Bâtiment IV par le bail du 7 du Bâtiment I, et disparaître
 * un départ bien réel.
 */
function couvert(couvertures: Couverture[], boxId: string, mois: string): boolean {
  return couvertures.some(
    (c) =>
      c.boxId === boxId &&
      (c.debut === null || c.debut <= mois) &&
      (c.fin === null || c.fin >= mois)
  );
}

/**
 * Tout ce qui ne rapporte pas, dans les `nbMois` mois qui viennent.
 *
 * Deux natures réunies dans une seule liste, parce qu'elles coûtent la même
 * chose : un box déjà vide, et un box dont le locataire part. Les séparer
 * obligeait à additionner de tête deux chiffres qui répondent à la même
 * question — combien me manque-t-il par mois.
 *
 * **Un bail qui s'achève le 31 octobre libère le box en novembre.** La version
 * précédente classait ce départ en octobre puis l'écartait comme « déjà dû »,
 * si bien qu'une sortie de fin de mois n'apparaissait nulle part. C'est le
 * mois *suivant* la fin qui compte : c'est à partir de lui que le loyer cesse
 * de rentrer.
 *
 * Deux écueils que l'historique rend tout sauf théoriques :
 *
 * Un départ **sans box** ne dit rien d'une vacance — on ignore quelle case se
 * libère, et trois contrats clos du carnet sont dans ce cas. Ils sont écartés.
 *
 * Un départ dont le box a été **repris** depuis n'en est plus un : le box 7 a
 * changé de locataire au 1er septembre, et compter la sortie de l'ancienne
 * reviendrait à annoncer vide une case occupée et payée.
 */
export function aRelouer(
  departs: EntreeDepart[],
  vides: EntreeVide[],
  couvertures: Couverture[],
  periode: string,
  nbMois = 3
): ABrelouer[] {
  const horizon = decale(periode, nbMois);

  const sorties: ABrelouer[] = departs
    .filter((d): d is EntreeDepart & { boxId: string; box: string } => d.boxId !== null)
    .map((d) => ({ depart: d, disponibleLe: decale(d.dateFin.slice(0, 7), 1) }))
    // Le mois affiché compte : un bail clos le mois dernier laisse déjà le box
    // vide ce mois-ci, et c'est un manque à gagner en cours.
    .filter(({ disponibleLe }) => disponibleLe <= horizon)
    .filter(({ depart, disponibleLe }) => !couvert(couvertures, depart.boxId, disponibleLe))
    .map(({ depart, disponibleLe }) => ({
      disponibleLe,
      boxId: depart.boxId,
      box: depart.box ?? "",
      batiment: depart.batiment,
      locataire: depart.locataire,
      tarif: depart.tarifIndicatif ?? (depart.loyer > 0 ? depart.loyer : null),
      tarifHerite: depart.tarifIndicatif === null && depart.loyer > 0,
      reserve: false,
    }));

  const deja: ABrelouer[] = vides.map((v) => ({
    disponibleLe: null,
    boxId: v.boxId,
    box: v.box,
    batiment: v.batiment,
    locataire: null,
    tarif: v.tarifIndicatif,
    tarifHerite: false,
    reserve: v.reserve ?? false,
  }));

  // Un box déjà rendu par son locataire figure dans les deux listes : il est
  // marqué libre, et son bail porte une date de fin. On ne le compte qu'une
  // fois, et c'est la ligne « déjà vide » qui l'emporte — elle dit le manque
  // à gagner en cours, pas un départ à anticiper.
  const videsParBox = new Set(deja.map((v) => v.boxId));

  return [...deja, ...sorties.filter((s) => !videsParBox.has(s.boxId))].sort(
    (a, b) =>
      (a.disponibleLe ?? "").localeCompare(b.disponibleLe ?? "") ||
      a.box.localeCompare(b.box, "fr", { numeric: true })
  );
}

/**
 * Le manque à gagner mensuel : la somme des tarifs, **réservations exclues**.
 *
 * Un box vide mais déjà reloué pour le mois prochain n'est pas une perte à
 * combler : elle l'est déjà. Le compter gonflerait le chiffre au moment même
 * où la relocation vient d'aboutir.
 */
export function manqueAGagner(lignes: ABrelouer[]): number {
  return lignes.reduce((somme, l) => somme + (l.reserve ? 0 : l.tarif ?? 0), 0);
}

/**
 * Couleur de la marge de manœuvre, du rouge au vert.
 *
 * Les bornes viennent de l'exploitation : en dessous de six box de marge on
 * est en zone de vigilance, au-dessus de treize on respire. Entre les deux la
 * teinte glisse continûment, pour qu'un box perdu se voie sans avoir à lire
 * le chiffre.
 */
export const MARGE_ROUGE = 6;
export const MARGE_VERTE = 13;

export function couleurMarge(boxAvantDeficit: number): string {
  if (boxAvantDeficit <= MARGE_ROUGE) return "hsl(2 72% 44%)";
  if (boxAvantDeficit >= MARGE_VERTE) return "hsl(146 62% 32%)";

  // Interpolation de la teinte seule : la saturation et la clarté restent
  // tenues, sinon le milieu de l'échelle vire au jaune illisible.
  const part = (boxAvantDeficit - MARGE_ROUGE) / (MARGE_VERTE - MARGE_ROUGE);
  const teinte = Math.round(2 + part * 144);
  const saturation = Math.round(72 - part * 10);
  const clarte = Math.round(44 - part * 12);
  return `hsl(${teinte} ${saturation}% ${clarte}%)`;
}

/**
 * Décalage de `n` mois sur une période `AAAA-MM`.
 *
 * Dupliqué ici plutôt qu'importé de `period.ts` pour garder ce module sans
 * dépendance : il ne manipule que des nombres et des périodes.
 */
function decale(periode: string, n: number): string {
  const annee = Number(periode.slice(0, 4));
  const mois = Number(periode.slice(5, 7));
  const total = annee * 12 + (mois - 1) + n;
  return `${String(Math.floor(total / 12)).padStart(4, "0")}-${String((total % 12) + 1).padStart(2, "0")}`;
}

// ---------------------------------------------------------------------------
// Trajectoire du seuil
// ---------------------------------------------------------------------------

/** L'état de la marge à un mois donné. */
export type PointMarge = {
  periode: string;
  /** Loyers dus ce mois-là, départs connus déduits — avant abattement. */
  loyersDus: number;
  /** Ce qu'on s'attend à encaisser : les loyers dus, abattement déduit. */
  caEncaissable: number;
  /** Charges retenues : les saisies, ou le plancher de prudence. */
  charges: number;
  marge: number;
  /** Box qui peuvent encore se vider ce mois-là. Null si indécidable. */
  boxAvantDeficit: number | null;
  /** Box loués ce mois-là. */
  boxLoues: number;
  /** Box perdus depuis le premier mois de la trajectoire. */
  departsCumules: number;
};

export type Trajectoire = {
  points: PointMarge[];
  /** Marge au premier mois — le chiffre d'aujourd'hui. */
  margeInitiale: number | null;
  /** Marge au dernier mois, une fois les départs connus encaissés. */
  margeFinale: number | null;
  /** Box dont on sait déjà qu'ils se libèrent sur l'horizon. */
  departsConnus: number;
  /**
   * Premier mois où la marge ne supporte plus un départ de plus, sans être
   * encore négative. C'est l'alerte avancée : on gagne encore de l'argent,
   * mais le prochain box vide fait basculer.
   */
  seuilAtteintLe: string | null;
  /**
   * Premier mois réellement déficitaire : les charges passent devant les
   * loyers. Null tant que l'horizon ne le montre pas — ce qui ne veut pas
   * dire que cela n'arrivera jamais, seulement pas dans ces mois-là.
   */
  basculeLe: string | null;
};

/**
 * Comment le seuil se déplace, mois après mois, sous l'effet des seuls
 * départs déjà connus.
 *
 * Le chiffre du jour ne suffit pas à décider : dix-sept box de marge est
 * rassurant, mais si trois sorties sont déjà signées pour janvier, c'est
 * quatorze qu'il faut lire — et c'est au moment de relouer qu'on veut le
 * savoir, pas en janvier.
 *
 * La trajectoire ne prévoit rien : elle ne fait que porter en avant ce qui
 * est **déjà écrit** dans les contrats. Aucun départ supposé, aucune
 * relocation espérée. C'est un plancher, pas une prévision.
 */
export function trajectoireMarge(
  mois: Array<{ periode: string; loyersDus: number[]; charges: number }>,
  prudence: Prudence = PRUDENCE_NULLE
): Trajectoire {
  const points: PointMarge[] = mois.map(({ periode, loyersDus, charges }) => {
    const m = margeMensuelle(loyersDus, charges, prudence);
    return {
      periode,
      loyersDus: loyersDus.reduce((somme, l) => somme + l, 0),
      caEncaissable: m.caEncaissable,
      charges: m.chargesRetenues,
      marge: m.marge,
      boxAvantDeficit: m.boxAvantDeficit,
      boxLoues: loyersDus.length,
      departsCumules: 0,
    };
  });

  const premier = points[0];
  for (const p of points) {
    // Un mois peut gagner des box autant qu'en perdre : le cumul se lit comme
    // un solde, et reste à zéro plutôt que de devenir négatif — « −2 départs »
    // ne voudrait rien dire.
    p.departsCumules = Math.max(0, (premier?.boxLoues ?? 0) - p.boxLoues);
  }

  const dernier = points.at(-1);

  return {
    points,
    margeInitiale: premier?.boxAvantDeficit ?? null,
    margeFinale: dernier?.boxAvantDeficit ?? null,
    departsConnus: dernier?.departsCumules ?? 0,
    seuilAtteintLe: points.find((p) => p.boxAvantDeficit === 0)?.periode ?? null,
    basculeLe: points.find((p) => p.marge < 0)?.periode ?? null,
  };
}
