"use server";

// Fin de vie d'un contrat : le clore, ou l'effacer.
//
// Le carnet savait créer un contrat, lui donner un box, le lui retirer et
// changer son loyer. Il ne savait pas y **mettre fin**, et ce trou a produit
// exactement l'incohérence qu'on pouvait en attendre : quand un locataire
// rendait l'un de ses deux box, le seul geste offert était « détacher le
// box ». Le box partait, le contrat restait — et son loyer continuait d'être
// réclamé à un locataire qui n'occupait plus rien.
//
// Détacher et clore sont deux intentions opposées, qu'un seul bouton ne peut
// pas servir :
//
//   détacher = « je me suis trompé de case » → le contrat cherche son box ;
//   clore    = « le locataire est parti »    → le contrat s'arrête.
//
// Les deux existent ici, nommées pour ce qu'elles font.

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/actions/result";
import { requireAdmin, requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { dernierJour, isPeriode } from "@/lib/suivi/period";
import { estModeDemo } from "@/lib/suivi/repository";

function rafraichit(locataireId?: string): void {
  revalidatePath("/suivi");
  revalidatePath("/suivi/box");
  revalidatePath("/suivi/locataires");
  revalidatePath("/suivi/tableau-de-bord");
  if (locataireId) revalidatePath(`/suivi/locataire/${locataireId}`);
}

/**
 * Clôt un contrat à la fin du mois choisi.
 *
 * C'est le geste du départ, et il est délibérément distinct de la suppression :
 * le bail a existé, ses règlements sont des faits comptables, et les effacer
 * pour cause de déménagement serait une perte d'information. Le contrat garde
 * donc son historique et cesse simplement de courir.
 *
 * La fin se pose au **dernier jour du mois** : tout mois commencé est dû, et
 * c'est la règle que `contratDuPour` applique partout ailleurs. Clore au 15
 * ne changerait rien au montant réclamé et laisserait croire le contraire.
 */
export async function clotureContrat(
  contratId: string,
  periodeFin: string
): Promise<ActionResult> {
  if (!isPeriode(periodeFin)) return fail("Le mois de sortie est invalide.");

  if (estModeDemo()) return fail("Clôture indisponible en mode démo.");
  await requireStaff();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_contrats")
    .update({ date_fin: dernierJour(periodeFin), updated_at: new Date().toISOString() })
    .eq("id", contratId)
    .select("id, locataire_id");

  if (error) return fail(error.message);
  // Une politique RLS qui refuse une mise à jour ne renvoie pas d'erreur :
  // elle ne touche aucune ligne. Compter est le seul moyen de le savoir.
  if (!data || data.length === 0) {
    return fail("Contrat introuvable, ou modification non autorisée.");
  }

  rafraichit(data[0].locataire_id);
  return ok;
}

/** Rouvre un contrat clos par erreur : la date de fin disparaît. */
export async function rouvreContrat(contratId: string): Promise<ActionResult> {
  if (estModeDemo()) return fail("Réouverture indisponible en mode démo.");
  await requireStaff();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_contrats")
    .update({ date_fin: null, updated_at: new Date().toISOString() })
    .eq("id", contratId)
    .select("id, locataire_id");

  if (error) return fail(error.message);
  if (!data || data.length === 0) {
    return fail("Contrat introuvable, ou modification non autorisée.");
  }

  rafraichit(data[0].locataire_id);
  return ok;
}

export type ResultatSuppression = ActionResult & {
  /** Règlements qui empêchent la suppression, quand il y en a. */
  reglements?: number;
};

/**
 * Supprime un contrat créé par erreur.
 *
 * Réservé à l'administrateur, et refusé dès qu'un règlement y pend : un
 * contrat qui a encaissé de l'argent n'a pas été créé par erreur, il a servi.
 * Le supprimer effacerait les règlements avec lui — la contrainte de clé
 * étrangère s'en chargerait en silence — et ferait disparaître des
 * encaissements des totaux du mois comme s'ils n'avaient jamais eu lieu.
 *
 * Pour un contrat qui a vécu, c'est `clotureContrat` qu'il faut.
 */
export async function supprimeContrat(contratId: string): Promise<ResultatSuppression> {
  if (estModeDemo()) return fail("Suppression indisponible en mode démo.");
  await requireAdmin();

  const supabase = await createClient();

  const { count, error: erreurCompte } = await supabase
    .from("sr_reglements")
    .select("id", { count: "exact", head: true })
    .eq("contrat_id", contratId);

  if (erreurCompte) return fail(erreurCompte.message);

  if ((count ?? 0) > 0) {
    return {
      ...fail(
        `Ce contrat porte ${count} règlement${count === 1 ? "" : "s"} : il a servi, il ne peut pas être effacé. Clôturez-le à la place.`
      ),
      reglements: count ?? 0,
    };
  }

  const { data, error } = await supabase
    .from("sr_contrats")
    .delete()
    .eq("id", contratId)
    .select("id, locataire_id");

  if (error) return fail(error.message);
  if (!data || data.length === 0) {
    return fail("Contrat introuvable, ou suppression réservée à l'administrateur.");
  }

  rafraichit(data[0].locataire_id);
  return ok;
}
