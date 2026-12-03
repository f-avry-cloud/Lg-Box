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
// Le geste de clôture lui-même vit dans `suivi-box.ts`, sous le nom
// `programmeSortie` : il existait déjà, servi par le seul bloc qui affichait
// un locataire en place. Ce qui manquait n'était pas la fonction mais le
// chemin pour l'atteindre — d'où l'impression qu'on ne pouvait pas clore.
//
// Ce fichier ne garde donc que ce qui n'existait nulle part : effacer un
// contrat saisi par erreur.

import { revalidatePath } from "next/cache";

import { fail, ok, type ActionResult } from "@/lib/actions/result";
import { requireAdmin } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { estModeDemo } from "@/lib/suivi/repository";

function rafraichit(locataireId?: string): void {
  revalidatePath("/suivi");
  revalidatePath("/suivi/box");
  revalidatePath("/suivi/locataires");
  revalidatePath("/suivi/tableau-de-bord");
  if (locataireId) revalidatePath(`/suivi/locataire/${locataireId}`);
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
