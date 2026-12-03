"use server";

// Server Actions de l'application « Suivi des règlements ».
//
// Critère d'acceptation n°6 : aucune donnée personnelle n'est journalisée.
// Ces actions ne manipulent que des identifiants et des montants, et ne
// tracent rien dans activity_log — le carnet d'encaissement n'a pas besoin
// d'un journal d'audit nominatif.

import { revalidatePath } from "next/cache";

import { requireStaff } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { echecEcriture, fail, ok, type ActionResult } from "@/lib/actions/result";
import { contratOccupeOuReserve } from "@/lib/suivi/contrat";
import { isPeriode, periodeCourante, premierJour } from "@/lib/suivi/period";
import {
  annuleReglement,
  enregistreObservations,
  enregistreReglement,
  estModeDemo,
} from "@/lib/suivi/repository";
import { MOYENS_PAIEMENT, type MoyenPaiement } from "@/lib/suivi/types";

/**
 * Le mode démo tourne sans Supabase, donc sans session : exiger un profil
 * staff y provoquerait une redirection vers /connexion, elle-même inopérante.
 */
async function autorise(): Promise<void> {
  if (estModeDemo()) return;
  await requireStaff();
}

function verifiePeriode(periode: string): string | null {
  return isPeriode(periode) ? null : `Période invalide : ${periode}`;
}

/**
 * Le geste principal : un tap qui bascule payé / non payé.
 * Marquer comme payé sans montant vaut « loyer plein » (voir encaisseLigne).
 */
export async function basculeReglement(
  contratId: string,
  periode: string,
  paye: boolean
): Promise<ActionResult> {
  const erreurPeriode = verifiePeriode(periode);
  if (erreurPeriode) return fail(erreurPeriode);

  // `autorise` redirige vers la connexion quand la session a expiré, et
  // `redirect` lève : l'appeler dans le `try` ferait capturer la redirection
  // par le `catch`, qui l'afficherait comme une erreur « NEXT_REDIRECT ».
  await autorise();

  try {
    if (paye) {
      await enregistreReglement(contratId, periode, {
        statut: "paye",
        montant_encaisse_eur: 0,
        date_encaissement: new Date().toISOString().slice(0, 10),
      });
    } else {
      await annuleReglement(contratId, periode);
    }
    revalidatePath("/suivi");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Enregistrement impossible.");
  }
}

export type DetailReglement = {
  montant: number;
  date: string | null;
  moyen: string | null;
  note: string | null;
};

/**
 * Saisie détaillée depuis la feuille modale : montant partiel, date réelle
 * d'encaissement, moyen de paiement.
 */
export async function enregistreDetailReglement(
  contratId: string,
  periode: string,
  loyerMensuel: number,
  detail: DetailReglement
): Promise<ActionResult> {
  const erreurPeriode = verifiePeriode(periode);
  if (erreurPeriode) return fail(erreurPeriode);

  const montant = Math.round(Number(detail.montant));
  if (!Number.isFinite(montant) || montant < 0) {
    return fail("Le montant encaissé doit être un nombre positif.");
  }

  const moyen =
    detail.moyen && (MOYENS_PAIEMENT as readonly string[]).includes(detail.moyen)
      ? (detail.moyen as MoyenPaiement)
      : null;

  // Le statut se déduit du montant : c'est la règle métier, pas un choix laissé
  // à l'interface. Un encaissement complet (ou davantage : régularisation)
  // solde le mois, un encaissement moindre le laisse partiel.
  const statut = montant === 0 ? "attendu" : montant >= loyerMensuel ? "paye" : "partiel";

  await autorise();

  try {
    if (statut === "attendu") {
      await annuleReglement(contratId, periode);
    } else {
      await enregistreReglement(contratId, periode, {
        statut,
        montant_encaisse_eur: montant,
        date_encaissement: detail.date || new Date().toISOString().slice(0, 10),
        moyen,
        note: detail.note?.trim() || null,
      });
    }

    revalidatePath("/suivi");
    revalidatePath(`/suivi/locataire`, "layout");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Enregistrement impossible.");
  }
}

/** Observations libres de la fiche locataire, sauvegardées à la perte de focus. */
export async function sauvegardeObservations(
  locataireId: string,
  observations: string
): Promise<ActionResult> {
  if (observations.length > 5000) {
    return fail("Les observations sont limitées à 5 000 caractères.");
  }

  await autorise();

  try {
    await enregistreObservations(locataireId, observations);
    revalidatePath(`/suivi/locataire/${locataireId}`);
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Enregistrement impossible.");
  }
}

// ---------------------------------------------------------------------------
// Rapprochement box ↔ locataire
// ---------------------------------------------------------------------------

/**
 * Rattache un box du référentiel de l'app à un contrat du carnet.
 *
 * Depuis que l'app a son propre référentiel de box (`sr_box`), ce geste se
 * réduit à poser `box_id` : plus besoin de recopier une unité du back-office,
 * ni de retrouver un box sur un libellé de bâtiment que les deux référentiels
 * n'écrivaient pas pareil. Le back-office n'est ni lu ni écrit ici.
 *
 * `periodeEffet` fixe le premier mois dû (`date_debut` au 1er du mois choisi).
 * C'est ce qui empêche la facturation groupée de réclamer un loyer à quelqu'un
 * qui n'entre que le mois prochain. Omise ou nulle, la date d'entrée du
 * contrat n'est pas touchée : rattacher tardivement le box d'un locataire déjà
 * en place ne doit pas réécrire son ancienneté.
 */
export async function rattacheBoxAuContrat(
  contratId: string,
  boxId: string,
  periodeEffet?: string | null
): Promise<ActionResult> {
  await autorise();
  if (estModeDemo()) return fail("Rattachement indisponible en mode démo.");

  try {

    const supabase = await createClient();

    // Un box ne peut porter qu'un locataire à la fois — mais un contrat dont
    // la sortie a pris effet ne compte plus : le box est libre, même si la
    // ligne conserve son box_id pour l'historique.
    const { data: autres, error: erreurLecture } = await supabase
      .from("sr_contrats")
      .select("id, date_debut, date_fin")
      .eq("box_id", boxId)
      .neq("id", contratId);

    if (erreurLecture) return fail(erreurLecture.message);

    const periode = periodeCourante();
    const occupe = (autres ?? []).some((c) => contratOccupeOuReserve(periode, c.date_debut, c.date_fin));
    if (occupe) return fail("Ce box est déjà rattaché à un autre locataire.");

    const modification: { box_id: string; updated_at: string; date_debut?: string } = {
      box_id: boxId,
      updated_at: new Date().toISOString(),
    };

    if (periodeEffet != null) {
      if (!isPeriode(periodeEffet)) return fail(`Période invalide : ${periodeEffet}`);
      modification.date_debut = premierJour(periodeEffet);
    }

    const echec = echecEcriture(
      await supabase
      .from("sr_contrats")
      .update(modification)
      .eq("id", contratId).select("id"),
      "Contrat introuvable, ou modification non autorisée."
    );
    if (echec) return echec;

    revalidatePath("/suivi");
    revalidatePath("/suivi/box");
    revalidatePath("/suivi/tableau-de-bord");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Rattachement impossible.");
  }
}

/** Détache le box d'un contrat : la ligne repasse en « box à identifier ». */
export async function detacheBoxDuContrat(contratId: string): Promise<ActionResult> {
  await autorise();
  if (estModeDemo()) return fail("Détachement indisponible en mode démo.");

  try {

    const supabase = await createClient();
    const echec = echecEcriture(
      await supabase
      .from("sr_contrats")
      .update({ box_id: null, updated_at: new Date().toISOString() })
      .eq("id", contratId).select("id"),
      "Contrat introuvable, ou modification non autorisée."
    );
    if (echec) return echec;

    revalidatePath("/suivi");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Détachement impossible.");
  }
}

/**
 * Donne un **second** box à un locataire déjà logé : crée un nouveau contrat.
 *
 * Un contrat ne porte qu'un box, et le loyer vit sur le contrat. Deux box
 * veulent donc deux contrats — c'est la maille du back-office, et la seule qui
 * sache dire ce que rapporte un box. Sans ce chemin, une location à deux box
 * restait un contrat unique au montant global, et la fiche du box affichait le
 * loyer des deux.
 *
 * `source` permet de répartir ce montant global au lieu de l'augmenter : on
 * abaisse le loyer du contrat existant du même coup. C'est facultatif —
 * ajouter un box à un locataire qui paiera davantage est tout aussi légitime,
 * et l'écran affiche l'écart dans les deux cas.
 */
export async function ajouteBoxAuLocataire(saisie: {
  locataireId: string;
  boxId: string;
  loyer: number;
  periodeEffet: string;
  source: { contratId: string; loyerNouveau: number } | null;
}): Promise<ActionResult> {
  const erreurPeriode = verifiePeriode(saisie.periodeEffet);
  if (erreurPeriode) return fail(erreurPeriode);

  const loyer = Math.round(Number(saisie.loyer));
  if (!Number.isFinite(loyer) || loyer <= 0) {
    return fail("Le loyer du nouveau box doit être un nombre positif.");
  }

  if (saisie.source) {
    const restant = Math.round(Number(saisie.source.loyerNouveau));
    if (!Number.isFinite(restant) || restant < 0) {
      return fail("Le loyer restant sur le contrat d'origine doit être positif ou nul.");
    }
  }

  await autorise();
  if (estModeDemo()) return fail("Affectation indisponible en mode démo.");

  try {

    const supabase = await createClient();

    // Même garde qu'au rattachement : un box ne porte qu'un locataire à la
    // fois, sauf contrat dont la sortie a déjà pris effet.
    const { data: autres, error: erreurLecture } = await supabase
      .from("sr_contrats")
      .select("id, date_debut, date_fin")
      .eq("box_id", saisie.boxId);

    if (erreurLecture) return fail(erreurLecture.message);

    const periode = periodeCourante();
    if ((autres ?? []).some((c) => contratOccupeOuReserve(periode, c.date_debut, c.date_fin))) {
      return fail("Ce box est déjà rattaché à un autre locataire.");
    }

    const echec = echecEcriture(
      await supabase.from("sr_contrats").insert({
      locataire_id: saisie.locataireId,
      box_id: saisie.boxId,
      loyer_mensuel_eur: loyer,
      date_debut: premierJour(saisie.periodeEffet),
      date_fin: null,
    }).select("id"),
      "Contrat introuvable, ou modification non autorisée."
    );
    if (echec) return echec;

    // La répartition ne s'applique qu'après la création : si celle-ci échoue,
    // le contrat d'origine garde son loyer et rien n'est perdu.
    if (saisie.source) {
      const { data: ajuste, error: erreurSource } = await supabase
        .from("sr_contrats")
        .update({
          loyer_mensuel_eur: Math.round(Number(saisie.source.loyerNouveau)),
          updated_at: new Date().toISOString(),
        })
        .eq("id", saisie.source.contratId)
        .select("id");

      if (erreurSource) {
        return fail(
          `Le second box a été créé, mais le loyer d'origine n'a pas pu être ajusté : ${erreurSource.message}`
        );
      }
      // Silencieusement sans effet, la répartition laisserait le locataire
      // payer deux fois le montant global : on le dit plutôt que de le taire.
      if (!ajuste || ajuste.length === 0) {
        return fail(
          "Le second box a été créé, mais le loyer d'origine n'a pas pu être ajusté : contrat introuvable."
        );
      }
    }

    revalidatePath("/suivi");
    revalidatePath("/suivi/box");
    revalidatePath("/suivi/tableau-de-bord");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Affectation impossible.");
  }
}

/**
 * Crée un locataire et son premier contrat, depuis le téléphone.
 *
 * Il n'existait aucun chemin pour cela : le carnet ne connaissait que les
 * locataires venus de l'import. Un nouvel arrivant obligeait à passer par le
 * back-office, ou à relancer un import.
 *
 * Le contrat naît avec son loyer et sa date d'effet — un locataire qui entre
 * le mois prochain ne doit pas être facturé ce mois-ci. `boxId` peut rester
 * nul : le contrat rejoint alors la file des « box à identifier », ce qui est
 * un état légitime et déjà géré partout.
 */
export async function creeLocataireAvecContrat(saisie: {
  nom: string;
  societe: string | null;
  telephone: string | null;
  email: string | null;
  loyer: number;
  periodeEffet: string;
  boxId: string | null;
}): Promise<ActionResult> {
  const nom = saisie.nom.trim();
  if (!nom) return fail("Le nom du locataire est obligatoire.");

  const erreurPeriode = verifiePeriode(saisie.periodeEffet);
  if (erreurPeriode) return fail(erreurPeriode);

  const loyer = Math.round(Number(saisie.loyer));
  if (!Number.isFinite(loyer) || loyer <= 0) {
    return fail("Le loyer doit être un nombre positif.");
  }

  await autorise();
  if (estModeDemo()) return fail("Création indisponible en mode démo.");

  try {

    const supabase = await createClient();
    const dateEffet = premierJour(saisie.periodeEffet);

    // Le box est vérifié avant de créer quoi que ce soit : mieux vaut refuser
    // que laisser un locataire sans contrat derrière une erreur.
    if (saisie.boxId) {
      const { data: autres, error: erreurLecture } = await supabase
        .from("sr_contrats")
        .select("id, date_debut, date_fin")
        .eq("box_id", saisie.boxId);

      if (erreurLecture) return fail(erreurLecture.message);

      const periode = periodeCourante();
      if ((autres ?? []).some((c) => contratOccupeOuReserve(periode, c.date_debut, c.date_fin))) {
        return fail("Ce box est déjà rattaché à un autre locataire.");
      }
    }

    const { data: locataire, error: erreurLocataire } = await supabase
      .from("sr_locataires")
      .insert({
        nom,
        societe: saisie.societe?.trim() || null,
        telephone: saisie.telephone?.trim() || null,
        email: saisie.email?.trim() || null,
        date_entree: dateEffet,
        actif: true,
      })
      .select("id")
      .single();

    if (erreurLocataire) return fail(erreurLocataire.message);

    const { error: erreurContrat } = await supabase.from("sr_contrats").insert({
      locataire_id: locataire.id,
      box_id: saisie.boxId,
      loyer_mensuel_eur: loyer,
      date_debut: dateEffet,
      date_fin: null,
    });

    if (erreurContrat) {
      // Le locataire existe désormais sans contrat : on le dit, plutôt que de
      // laisser croire à un échec complet et de le faire ressaisir en double.
      return fail(
        `${nom} a été créé, mais son contrat n'a pas pu l'être : ${erreurContrat.message}`
      );
    }

    revalidatePath("/suivi");
    revalidatePath("/suivi/box");
    revalidatePath("/suivi/tableau-de-bord");
    // L'annuaire aussi : c'est l'écran depuis lequel on crée un locataire,
    // et l'oublier le laissait absent de la liste au moment même où on vient
    // de l'ajouter — ce qui se lit comme un échec.
    revalidatePath("/suivi/locataires");
    return ok;
  } catch (erreur) {
    return fail(erreur instanceof Error ? erreur.message : "Création impossible.");
  }
}
