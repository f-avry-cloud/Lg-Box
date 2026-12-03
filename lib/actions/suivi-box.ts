"use server";

// Gestion du référentiel de box **propre à l'application mobile** (table
// `sr_box`).
//
// Règle du projet : l'app mobile ne écrit jamais dans le back-office. Elle
// lit `units` pour informer (occupation, rapprochement), jamais pour modifier.
// Corriger un numéro ou une surface depuis le téléphone touche donc `sr_box`
// et rien d'autre — le travail fait dans /admin reste intact tant qu'on n'a
// pas décidé, explicitement, de reporter les corrections.
//
// Le pont entre les deux reste `sr_box.unit_id`, renseigné au rapprochement.

import { revalidatePath } from "next/cache";

import { requireStaff } from "@/lib/auth";
import { echecEcriture, fail, ok, type ActionResult } from "@/lib/actions/result";
import { createClient } from "@/lib/supabase/server";
import { contratOccupeOuReserve } from "@/lib/suivi/contrat";
import { dernierJour, isPeriode, periodeCourante, premierJour } from "@/lib/suivi/period";
import { estModeDemo } from "@/lib/suivi/repository";

async function autorise(): Promise<ActionResult | null> {
  if (estModeDemo()) return fail("Modification indisponible en mode démo.");
  await requireStaff();
  return null;
}

function verifieSurface(surface: number | null): string | null {
  if (surface === null) return null;
  if (!Number.isFinite(surface) || surface <= 0) {
    return "La surface doit être un nombre positif.";
  }
  return null;
}

function rafraichit(): void {
  revalidatePath("/suivi/box");
  revalidatePath("/suivi");
  revalidatePath("/suivi/tableau-de-bord");
  // L'annuaire affiche le loyer lui aussi : l'oublier y laisserait l'ancien
  // montant après une révision faite depuis la fiche.
  revalidatePath("/suivi/locataires");
}

export type SaisieBox = {
  numero: string;
  batiment: string;
  /** null = surface inconnue, ce qui est un état légitime et fréquent. */
  surface_m2: number | null;
  /**
   * Tarif de référence, facultatif et non contraignant : il pré-remplit un
   * loyer à l'affectation, il ne le fixe pas. Le loyer facturé reste celui du
   * contrat, qui peut y déroger sans justification.
   */
  tarif_indicatif_eur: number | null;
};

function verifieTarif(tarif: number | null): string | null {
  if (tarif === null) return null;
  if (!Number.isFinite(tarif) || tarif <= 0) {
    return "Le tarif indicatif doit être un nombre positif.";
  }
  return null;
}

export async function modifieBox(boxId: string, saisie: SaisieBox): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const numero = saisie.numero.trim();
  const batiment = saisie.batiment.trim();
  if (!numero) return fail("Le numéro ne peut pas être vide.");
  if (!batiment) return fail("Le bâtiment ne peut pas être vide.");

  const erreurSurface = verifieSurface(saisie.surface_m2);
  if (erreurSurface) return fail(erreurSurface);

  const erreurTarif = verifieTarif(saisie.tarif_indicatif_eur);
  if (erreurTarif) return fail(erreurTarif);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_box")
    .update({
      numero,
      batiment,
      surface_m2: saisie.surface_m2,
      tarif_indicatif_eur: saisie.tarif_indicatif_eur,
    })
    .eq("id", boxId)
    .select("id");

  if (error) {
    if (error.code === "23505") return fail(`Le box ${numero} existe déjà dans ${batiment}.`);
    return fail(error.message);
  }
  // Une écriture refusée par RLS ne lève rien : elle ne touche aucune ligne.
  if (!data || data.length === 0) {
    return fail("Box introuvable, ou modification non autorisée.");
  }

  rafraichit();
  return ok;
}

export async function creeBox(saisie: SaisieBox): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const numero = saisie.numero.trim();
  const batiment = saisie.batiment.trim();
  if (!numero) return fail("Le numéro ne peut pas être vide.");
  if (!batiment) return fail("Le bâtiment ne peut pas être vide.");

  const erreurSurface = verifieSurface(saisie.surface_m2);
  if (erreurSurface) return fail(erreurSurface);

  const erreurTarif = verifieTarif(saisie.tarif_indicatif_eur);
  if (erreurTarif) return fail(erreurTarif);

  const supabase = await createClient();
  const { error } = await supabase.from("sr_box").insert({
    numero,
    batiment,
    surface_m2: saisie.surface_m2,
    tarif_indicatif_eur: saisie.tarif_indicatif_eur,
  });

  if (error) {
    if (error.code === "23505") return fail(`Le box ${numero} existe déjà dans ${batiment}.`);
    return fail(error.message);
  }

  rafraichit();
  return ok;
}

/**
 * Supprimer un box refuse tant qu'un contrat s'y rattache. La contrainte
 * `on delete set null` de sr_contrats.box_id ferait sinon repasser
 * silencieusement un locataire en « box à identifier ».
 */
export async function supprimeBox(boxId: string): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();

  const { count, error: erreurLecture } = await supabase
    .from("sr_contrats")
    .select("id", { count: "exact", head: true })
    .eq("box_id", boxId);

  if (erreurLecture) return fail(erreurLecture.message);
  if ((count ?? 0) > 0) {
    return fail("Ce box est rattaché à un locataire — détachez-le d'abord.");
  }

  const echec = echecEcriture(
    await supabase.from("sr_box").delete().eq("id", boxId).select("id"),
    "Box introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Périodicité de règlement du contrat qui occupe le box.
 *
 * Aujourd'hui purement descriptive : le carnet reste mensuel, un contrat
 * trimestriel apparaît donc « attendu » chaque mois. Le rendre réellement
 * trimestriel changerait les totaux mensuels — c'est une décision
 * d'exploitation, pas une conséquence à tirer en silence d'un champ ajouté.
 */
export async function modifiePeriodicite(
  contratId: string,
  periodicite: "mensuelle" | "trimestrielle"
): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase
    .from("sr_contrats")
    .update({ periodicite, updated_at: new Date().toISOString() })
    .eq("id", contratId).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Programme la sortie d'un locataire : le contrat reste dû jusqu'à la fin du
 * mois choisi, puis le box se libère de lui-même.
 *
 * Détacher sur-le-champ ferait disparaître le loyer du mois en cours, alors
 * que tout mois commencé est dû. On enregistre donc une date d'effet — fin du
 * mois courant si le préavis est échu, fin de M+1 ou de M+2 sinon.
 */
export async function programmeSortie(
  contratId: string,
  periodeFin: string
): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  if (!isPeriode(periodeFin)) return fail(`Période invalide : ${periodeFin}`);

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase
    .from("sr_contrats")
    .update({ date_fin: dernierJour(periodeFin), updated_at: new Date().toISOString() })
    .eq("id", contratId).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/** Annule une sortie programmée : le contrat redevient sans échéance. */
export async function annuleSortie(contratId: string): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase
    .from("sr_contrats")
    .update({ date_fin: null, updated_at: new Date().toISOString() })
    .eq("id", contratId).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Loyer mensuel du contrat qui occupe le box.
 *
 * Le loyer vit sur le contrat, jamais sur le box (le box n'a qu'un tarif
 * indicatif). Le corriger était jusqu'ici impossible depuis le téléphone : il
 * n'entrait qu'à l'import, ou à la création d'un second contrat. Une révision
 * de loyer obligeait donc à passer par le back-office.
 *
 * Aucune historisation : le carnet enregistre le loyer en cours, et les mois
 * déjà pointés gardent le montant réellement encaissé, qui est stocké sur le
 * règlement. Changer le loyer ne réécrit donc pas le passé.
 */
export async function modifieLoyerContrat(
  contratId: string,
  loyer: number
): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const montant = Math.round(Number(loyer));
  if (!Number.isFinite(montant) || montant <= 0) {
    return fail("Le loyer doit être un nombre positif.");
  }

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase
    .from("sr_contrats")
    .update({ loyer_mensuel_eur: montant, updated_at: new Date().toISOString() })
    .eq("id", contratId).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Déclare un box disponible à la location, ou revient sur cette déclaration.
 *
 * Il fallait quelqu'un pour l'affirmer. L'absence de contrat ne suffit pas :
 * 25 box du site n'en ont aucun alors qu'ils sont occupés par des locataires
 * pas encore rapprochés, et les annoncer libres reviendrait à proposer des box
 * déjà pris. Le défaut est donc « occupé », et ce geste est le seul moyen de
 * faire passer un box du côté de ce qui se loue.
 */
export async function declareBoxLibre(boxId: string, libre: boolean): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase.from("sr_box").update({ libre }).eq("id", boxId).select("id"),
    "Box introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Change les dates d'un contrat : entrée, et sortie éventuelle.
 *
 * C'était le dernier geste qui obligeait à ouvrir le back-office, et le
 * manque s'est fait sentir dès que le prorata est arrivé : la création fixe
 * toujours le 1er du mois, si bien qu'une entrée le 13 restait inexprimable
 * depuis le téléphone — c'est pourtant là qu'on la constate.
 *
 * La date de sortie suit le même chemin, pour la même raison : une
 * résiliation s'annonce au comptoir, pas au bureau.
 *
 * Le jour compte ici, et pas seulement le mois : c'est lui qui détermine le
 * prorata du premier mois (voir `lib/suivi/prorata.ts`). Pour la sortie en
 * revanche, tout mois commencé reste dû — le jour exact n'y change rien, mais
 * on l'enregistre tel qu'il a été annoncé.
 */
export async function modifieDatesContrat(
  contratId: string,
  dates: { dateDebut: string | null; dateFin: string | null }
): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;

  const estUneDate = (valeur: string) => /^\d{4}-\d{2}-\d{2}$/.test(valeur);

  if (dates.dateDebut !== null && !estUneDate(dates.dateDebut)) {
    return fail("La date d'entrée est invalide.");
  }
  if (dates.dateFin !== null && !estUneDate(dates.dateFin)) {
    return fail("La date de sortie est invalide.");
  }
  if (dates.dateDebut !== null && dates.dateFin !== null && dates.dateFin < dates.dateDebut) {
    return fail("La sortie ne peut pas précéder l'entrée.");
  }

  const supabase = await createClient();

  // Déplacer une entrée peut faire chevaucher deux baux sur le même box. La
  // garde est la même qu'au rattachement : un box ne porte qu'un locataire à
  // la fois, réservations comprises.
  const { data: contrat, error: erreurLecture } = await supabase
    .from("sr_contrats")
    .select("box_id")
    .eq("id", contratId)
    .maybeSingle();

  if (erreurLecture) return fail(erreurLecture.message);
  if (!contrat) return fail("Contrat introuvable.");

  if (contrat.box_id) {
    const { data: autres, error: erreurAutres } = await supabase
      .from("sr_contrats")
      .select("id, date_debut, date_fin")
      .eq("box_id", contrat.box_id)
      .neq("id", contratId);

    if (erreurAutres) return fail(erreurAutres.message);

    // On éprouve le mois d'entrée demandé : c'est à partir de lui que le
    // nouveau bail revendique le box.
    const moisEntree = (dates.dateDebut ?? premierJour(periodeCourante())).slice(0, 7);
    const conflit = (autres ?? []).some((c) =>
      contratOccupeOuReserve(moisEntree, c.date_debut, c.date_fin)
    );
    if (conflit) {
      return fail("Un autre locataire occupe déjà ce box à cette date.");
    }
  }

  const echec = echecEcriture(
    await supabase
    .from("sr_contrats")
    .update({
      date_debut: dates.dateDebut,
      date_fin: dates.dateFin,
      updated_at: new Date().toISOString(),
    })
    .eq("id", contratId).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}
