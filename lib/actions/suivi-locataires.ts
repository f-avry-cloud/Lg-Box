"use server";

// Le carnet d'adresses des locataires.
//
// Ces deux actions vivaient dans `suivi-reprise.ts`, fichier destiné à
// disparaître avec la campagne de reprise. Elles n'ont rien de temporaire :
// corriger un numéro faux et noter un arrivant sont des gestes du quotidien.
// Elles vivent donc ici, et l'écran Reprise les emprunte le temps qu'il dure.

import { revalidatePath } from "next/cache";

import { requireStaff } from "@/lib/auth";
import { echecEcriture, fail, ok, type ActionResult } from "@/lib/actions/result";
import { createClient } from "@/lib/supabase/server";
import { isPeriode, premierJour } from "@/lib/suivi/period";
import { estModeDemo } from "@/lib/suivi/repository";

export type SaisieLocataire = {
  nom: string;
  societe: string | null;
  telephone: string | null;
  email: string | null;
};

async function autorise(): Promise<ActionResult | null> {
  if (estModeDemo()) return fail("Modification indisponible en mode démo.");
  await requireStaff();
  return null;
}

function verifieSaisie(saisie: SaisieLocataire): string | null {
  if (!saisie.nom.trim()) return "Le nom est obligatoire.";
  const email = saisie.email?.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "L'adresse e-mail n'est pas valide.";
  }
  return null;
}

/**
 * Les écrans qui montrent un nom ou un numéro de locataire.
 *
 * Ils sont nombreux, et c'est le prix de coordonnées uniques : la liste du
 * mois, la fiche du box, le plan et l'annuaire lisent tous `sr_locataires`.
 * En oublier un laisserait un ancien numéro affiché quelque part.
 */
function rafraichit(locataireId?: string): void {
  revalidatePath("/suivi");
  revalidatePath("/suivi/locataires");
  revalidatePath("/suivi/box");
  revalidatePath("/suivi/reprise");
  if (locataireId) revalidatePath(`/suivi/locataire/${locataireId}`);
}

/**
 * Corrige les coordonnées d'un locataire.
 *
 * C'est en appelant qu'on découvre les numéros faux et les adresses périmées :
 * la correction doit se faire là où on s'en aperçoit, sans quitter l'écran ni
 * attendre le back-office.
 */
export async function modifieLocataire(
  locataireId: string,
  saisie: SaisieLocataire
): Promise<ActionResult> {
  const erreur = verifieSaisie(saisie);
  if (erreur) return fail(erreur);

  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase
    .from("sr_locataires")
    .update({
      nom: saisie.nom.trim(),
      societe: saisie.societe?.trim() || null,
      telephone: saisie.telephone?.trim() || null,
      email: saisie.email?.trim() || null,
      updated_at: new Date().toISOString(),
    })
    .eq("id", locataireId).select("id"),
    "Locataire introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit(locataireId);
  return ok;
}

/**
 * Ajoute un locataire sans contrat ni box.
 *
 * Le rattachement du box et la saisie du loyer se font ensuite depuis l'écran
 * Box : les exiger à cet instant ferait perdre l'information, alors que le cas
 * courant est justement qu'on note quelqu'un avant d'avoir tout réglé.
 * L'annuaire le signale tant que ce n'est pas fait — sans quoi il resterait
 * indéfiniment sans box, sans que rien ne le rappelle.
 */
export async function creeLocataire(saisie: SaisieLocataire): Promise<ActionResult> {
  const erreur = verifieSaisie(saisie);
  if (erreur) return fail(erreur);

  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase.from("sr_locataires").insert({
    nom: saisie.nom.trim(),
    societe: saisie.societe?.trim() || null,
    telephone: saisie.telephone?.trim() || null,
    email: saisie.email?.trim() || null,
    actif: true,
  }).select("id"),
    "Locataire introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit();
  return ok;
}

/**
 * Donne un contrat à un locataire qui n'en a pas, sans exiger de box.
 *
 * Le carnet savait créer un contrat depuis un box libre, jamais depuis le
 * locataire. Or les deux gestes ne surviennent pas au même moment : on note
 * quelqu'un et son loyer bien avant de savoir quel box lui revient — c'est
 * l'état de 21 contrats du carnet, et de tous ceux nés d'une reprise.
 *
 * Le rattachement du box se fait ensuite depuis l'écran Box, qui sait vérifier
 * qu'il n'est pas déjà pris. Ici il n'y a rien à vérifier : un contrat sans box
 * n'entre en conflit avec personne.
 */
export async function creeContratSansBox(saisie: {
  locataireId: string;
  loyer: number;
  /** Mois d'effet, « AAAA-MM ». Le contrat court du premier jour de ce mois. */
  periodeEffet: string;
}): Promise<ActionResult> {
  const loyer = Math.round(Number(saisie.loyer));
  if (!Number.isFinite(loyer) || loyer <= 0) {
    return fail("Le loyer doit être un nombre positif.");
  }
  if (!isPeriode(saisie.periodeEffet)) return fail("Le mois d'effet est invalide.");

  if (estModeDemo()) return fail("Création indisponible en mode démo.");
  await requireStaff();

  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase.from("sr_contrats").insert({
    locataire_id: saisie.locataireId,
    box_id: null,
    loyer_mensuel_eur: loyer,
    date_debut: premierJour(saisie.periodeEffet),
    date_fin: null,
    remarque: "Box à identifier",
  }).select("id"),
    "Contrat introuvable, ou modification non autorisée."
  );
  if (echec) return echec;

  rafraichit(saisie.locataireId);
  revalidatePath("/suivi/tableau-de-bord");
  return ok;
}
