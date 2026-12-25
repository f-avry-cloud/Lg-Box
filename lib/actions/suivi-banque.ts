"use server";

// Écran Banque : validation des virements reçus et classement des dépenses.
// Aucun ordre ne part vers la banque : la liaison est en lecture seule.

import { revalidatePath } from "next/cache";

import { requireStaff } from "@/lib/auth";
import { echecEcriture, fail, ok, type ActionResult } from "@/lib/actions/result";
import { createClient } from "@/lib/supabase/server";
import { CATEGORIES_DEPENSE } from "@/lib/suivi/banque";
import { isPeriode } from "@/lib/suivi/period";
import { estModeDemo } from "@/lib/suivi/repository";

const ABSENTE = "Opération introuvable, ou modification non autorisée.";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

async function autorise(): Promise<ActionResult | null> {
  if (estModeDemo()) return fail("Indisponible en mode démo.");
  await requireStaff();
  return null;
}

function rafraichit(): void {
  revalidatePath("/suivi/banque");
  revalidatePath("/suivi/tableau-de-bord");
  revalidatePath("/suivi");
}

/** Pointe le loyer au carnet. La base refuse un mois déjà réglé. */
export async function valideVirement(
  operationId: string,
  contratIds: string[],
  periode: string
): Promise<ActionResult> {
  if (!UUID.test(operationId) || contratIds.length === 0 || !contratIds.every((c) => UUID.test(c))) {
    return fail("Choisissez un locataire.");
  }
  if (!isPeriode(periode)) return fail("Le mois est invalide.");
  const refus = await autorise();
  if (refus) return refus;

  const supabase = await createClient();
  const { error } = await supabase.rpc("sr_valide_operation", {
    p_operation: operationId, p_contrats: contratIds, p_periode: periode,
  });
  if (error) return fail(error.message);
  rafraichit();
  return ok;
}

/** Met un virement de côté : il ne touche pas le carnet. */
export async function ecarteVirement(operationId: string): Promise<ActionResult> {
  const refus = await autorise();
  if (refus) return refus;
  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase.from("sr_operations").update({ statut: "ignore" })
      .eq("id", operationId).in("statut", ["propose", "a_verifier"]).select("id"),
    ABSENTE
  );
  if (echec) return echec;
  rafraichit();
  return ok;
}

export async function classeDepense(
  depenseId: string,
  saisie: { categorie: string; sansJustificatif: boolean }
): Promise<ActionResult> {
  if (!(CATEGORIES_DEPENSE as readonly string[]).includes(saisie.categorie)) {
    return fail("Choisissez une catégorie.");
  }
  const refus = await autorise();
  if (refus) return refus;
  const supabase = await createClient();
  const lecture = await supabase.from("sr_depenses").select("justificatif_url").eq("id", depenseId).maybeSingle();
  if (lecture.error || !lecture.data) return fail(ABSENTE);
  const statut = lecture.data.justificatif_url ? "classe" : saisie.sansJustificatif ? "ignore" : "a_classer";
  const echec = echecEcriture(
    await supabase.from("sr_depenses").update({ categorie: saisie.categorie, statut }).eq("id", depenseId).select("id"),
    ABSENTE
  );
  if (echec) return echec;
  rafraichit();
  return ok;
}

/**
 * Lie à la dépense un fichier déjà déposé dans l'espace privé. L'envoi se fait
 * depuis le navigateur : une photo dépasse la taille admise par une action.
 */
export async function lieJustificatif(depenseId: string, chemin: string): Promise<ActionResult> {
  if (!UUID.test(depenseId) || !/^[0-9]+\.(jpg|pdf)$/.test(chemin.replace(`depenses/${depenseId}/`, ""))) {
    return fail("Fichier inattendu.");
  }
  const refus = await autorise();
  if (refus) return refus;
  const supabase = await createClient();
  const echec = echecEcriture(
    await supabase.from("sr_depenses").update({ justificatif_url: chemin, statut: "classe" }).eq("id", depenseId).select("id"),
    ABSENTE
  );
  if (echec) return echec;
  rafraichit();
  return ok;
}

/** Lien valable une minute : le fichier reste privé. */
export async function lienJustificatif(depenseId: string): Promise<{ url?: string; error?: string }> {
  const refus = await autorise();
  if (refus) return { error: refus.error };
  const supabase = await createClient();
  const { data } = await supabase.from("sr_depenses").select("justificatif_url").eq("id", depenseId).maybeSingle();
  if (!data?.justificatif_url) return { error: "Aucun justificatif." };
  const { data: signe, error } = await supabase.storage.from("documents").createSignedUrl(data.justificatif_url, 60);
  return error ? { error: error.message } : { url: signe.signedUrl };
}
