// Accès aux données de l'application « Suivi des règlements ».
//
// Deux implémentations derrière la même interface :
//  - Supabase, sur les tables sr_* de la base du back-office ;
//  - un magasin en mémoire alimenté par le CSV, pour tourner en local sans base.
//
// C'est ici, et uniquement ici, que se décide laquelle est utilisée : les
// écrans et les Server Actions ne connaissent que cette interface.

import { createClient } from "@/lib/supabase/server";
import type { UnitFloor } from "@/types/database";
import { POSITIONS_DEMO } from "@/lib/suivi/demo-plan";
import type { ContratPayable, Depense, EtatBanque, OperationBanque } from "@/lib/suivi/banque";
import {
  demoBoxAvecOccupant,
  demoCharges,
  demoContrat,
  demoDemandes,
  demoEnregistreObservations,
  demoFiche,
  demoLignesMois,
  demoReglementsDeLAnnee,
  demoSupprimeReglement,
  demoUpsertReglement,
} from "@/lib/suivi/demo-store";
import { calculeTotaux, cumuleEncaisse, resumeFacturation } from "@/lib/suivi/totals";
import { chargesCumulees, chargesDuMois, totalCharges } from "@/lib/suivi/charges";
import { trieDemandes } from "@/lib/suivi/demandes";
import {
  contratsAVenir,
  contratsEnCours,
  trieLocataires,
  type LocataireAnnuaire,
} from "@/lib/suivi/locataires";
import { groupeParBatiment, parseBoxReferenceCsv } from "@/lib/suivi/box";
import { estPlace, type BoxPlan } from "@/lib/suivi/plan";
import { BOX_REFERENCE_CSV } from "@/lib/suivi/box-reference";
import { contratAVenir, contratDuPour, contratOccupeOuReserve } from "@/lib/suivi/contrat";
import {
  prudenceReelle,
  aRelouer,
  manqueAGagner,
  margeMensuelle,
  trajectoireMarge,
} from "@/lib/suivi/pilotage";
import { loyerDuPour } from "@/lib/suivi/prorata";
import type { DestinataireFacture, ParametresMail } from "@/lib/suivi/mail";
import type { EtatReprise, LocataireReprise } from "@/lib/suivi/reprise";
import type { Charge } from "@/lib/suivi/charges";
import {
  dateDuJour,
  parsePeriode,
  periodeCourante,
  premierJour,
  shiftPeriode,
} from "@/lib/suivi/period";
import { occupantsParBox } from "@/lib/suivi/disponibilite";
import {
  type Box,
  type BoxListe,
  type Contrat,
  type FicheLocataire,
  type GroupeBatiment,
  type LigneMois,
  type Locataire,
  type BoxRattachable,
  type DetailOccupation,
  type OccupantAVenir,
  type Periodicite,
  type CandidatAffectation,
  type DemandeReservation,
  type Reglement,
  type StatsTableauDeBord,
} from "@/lib/suivi/types";

/**
 * Mode démo si Supabase n'est pas configuré, ou si on le force via
 * SUIVI_DEMO=1 (utile pour montrer l'app sans toucher aux données réelles).
 */
export function estModeDemo(): boolean {
  if (process.env.SUIVI_DEMO === "1") return true;
  return !process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
}

// Formes renvoyées par les jointures Supabase, avant aplatissement.
type ContratJoint = Contrat & {
  sr_locataires: Pick<Locataire, "id" | "nom" | "societe"> | null;
  sr_box: Pick<Box, "numero" | "batiment"> | null;
};

export async function lignesDuMois(periode: string): Promise<LigneMois[]> {
  if (estModeDemo()) return demoLignesMois(periode);

  const supabase = await createClient();

  // Deux requêtes plutôt qu'une jointure sur les règlements : on veut TOUS les
  // contrats, y compris ceux sans ligne pour la période (= « attendu »), et un
  // left join filtré sur la période est plus fragile à écrire côté PostgREST.
  const [contratsRes, reglementsRes] = await Promise.all([
    supabase
      .from("sr_contrats")
      .select(
        "id, locataire_id, box_id, loyer_mensuel_eur, date_debut, date_fin, remarque, sr_locataires (id, nom, societe), sr_box (numero, batiment)"
      ),
    supabase.from("sr_reglements").select("*").eq("periode", periode),
  ]);

  if (contratsRes.error) throw new Error(contratsRes.error.message);
  if (reglementsRes.error) throw new Error(reglementsRes.error.message);

  const parContrat = new Map<string, Reglement>();
  for (const r of (reglementsRes.data ?? []) as Reglement[]) {
    parContrat.set(r.contrat_id, r);
  }

  return ((contratsRes.data ?? []) as unknown as ContratJoint[])
    .filter((c) => c.sr_locataires !== null)
    // Tout mois commencé est dû : un contrat sorti au 30 septembre reste
    // réclamé en septembre, et disparaît en octobre. Filtrer sur
    // « date_fin is null » l'aurait fait disparaître dès la programmation
    // de la sortie, avec le loyer du mois en cours.
    .filter((c) => contratDuPour(periode, c.date_debut, c.date_fin))
    .map((c) => {
      // Le mois de l'emménagement ne se réclame qu'au prorata des jours
      // restants. C'est le seul endroit qui le calcule : les totaux, la
      // facturation et le cash-flow lisent tous `loyer_mensuel_eur`.
      const du = loyerDuPour(periode, c.loyer_mensuel_eur, c.date_debut);

      return {
        contrat_id: c.id,
        locataire_id: c.sr_locataires!.id,
        nom: c.sr_locataires!.nom,
        societe: c.sr_locataires!.societe,
        box_numero: c.sr_box?.numero ?? null,
        batiment: c.sr_box?.batiment ?? null,
        loyer_mensuel_eur: du.montant,
        prorata: du.prorata,
        reglement: parContrat.get(c.id) ?? null,
      };
    });
}

export async function ficheLocataire(locataireId: string): Promise<FicheLocataire | null> {
  if (estModeDemo()) return demoFiche(locataireId);

  const supabase = await createClient();

  const { data: locataire, error } = await supabase
    .from("sr_locataires")
    .select("*")
    .eq("id", locataireId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  if (!locataire) return null;

  const { data: contrats, error: erreurContrats } = await supabase
    .from("sr_contrats")
    .select(
      "id, locataire_id, box_id, loyer_mensuel_eur, date_debut, date_fin, remarque, sr_box (id, numero, batiment, surface_m2)"
    )
    .eq("locataire_id", locataireId);

  if (erreurContrats) throw new Error(erreurContrats.message);

  const lignes = (contrats ?? []) as unknown as Array<Contrat & { sr_box: Box | null }>;
  const ids = lignes.map((c) => c.id);

  let reglements: Reglement[] = [];
  if (ids.length > 0) {
    const { data, error: erreurReglements } = await supabase
      .from("sr_reglements")
      .select("*")
      .in("contrat_id", ids);
    if (erreurReglements) throw new Error(erreurReglements.message);
    reglements = (data ?? []) as Reglement[];
  }

  return {
    locataire: locataire as Locataire,
    contrats: lignes.map(({ sr_box, ...contrat }) => ({ ...contrat, box: sr_box })),
    reglements,
  };
}

export async function contratParId(contratId: string): Promise<Contrat | null> {
  if (estModeDemo()) return demoContrat(contratId);

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_contrats")
    .select("id, locataire_id, box_id, loyer_mensuel_eur, date_debut, date_fin, remarque")
    .eq("id", contratId)
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as Contrat | null) ?? null;
}

export type PatchReglement = Partial<Omit<Reglement, "id" | "contrat_id" | "periode">>;

export async function enregistreReglement(
  contratId: string,
  periode: string,
  patch: PatchReglement
): Promise<void> {
  if (estModeDemo()) {
    demoUpsertReglement(contratId, periode, patch);
    return;
  }

  const supabase = await createClient();
  const { error } = await supabase.from("sr_reglements").upsert(
    {
      contrat_id: contratId,
      periode,
      statut: patch.statut ?? "paye",
      montant_encaisse_eur: patch.montant_encaisse_eur ?? 0,
      date_encaissement: patch.date_encaissement ?? null,
      moyen: patch.moyen ?? null,
      note: patch.note ?? null,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "contrat_id,periode" }
  );

  if (error) throw new Error(error.message);
}

/**
 * Annuler un règlement supprime la ligne au lieu de la passer à « attendu » :
 * l'absence de ligne EST l'état attendu, garder une ligne vide encombrerait la
 * table de 63 enregistrements inutiles par mois.
 */
export async function annuleReglement(contratId: string, periode: string): Promise<void> {
  if (estModeDemo()) {
    demoSupprimeReglement(contratId, periode);
    return;
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("sr_reglements")
    .delete()
    .eq("contrat_id", contratId)
    .eq("periode", periode);

  if (error) throw new Error(error.message);
}

export async function enregistreObservations(
  locataireId: string,
  observations: string
): Promise<void> {
  if (estModeDemo()) {
    demoEnregistreObservations(locataireId, observations);
    return;
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("sr_locataires")
    .update({
      observations: observations.trim() === "" ? null : observations,
      observations_updated_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", locataireId);

  if (error) throw new Error(error.message);
}


// ---------------------------------------------------------------------------
// Écran Box
// ---------------------------------------------------------------------------

/**
 * Le référentiel des box est celui du back-office (`units`), pas `sr_box` :
 * sr_box ne contient que les 39 box identifiés dans l'export d'encaissement,
 * alors que le site en compte davantage, et c'est bien la fiche back-office
 * que l'exploitant veut corriger depuis son téléphone.
 *
 * En mode démo, faute de base, la liste est reconstituée depuis le CSV — en
 * lecture seule (voir `boxModifiables`).
 */
export async function listeBox(): Promise<GroupeBatiment[]> {
  if (estModeDemo()) return groupeParBatiment(demoBoxListe());

  const supabase = await createClient();

  // Le référentiel de l'app est `sr_box`, pas `units` : corriger un numéro ou
  // une surface depuis le téléphone ne doit rien changer au back-office.
  // `unit_id` reste le pont, renseigné au rapprochement, jamais écrit ici.
  const periode = periodeCourante();

  const [boxRes, contratsRes, reglementsRes] = await Promise.all([
    supabase.from("sr_box").select("id, numero, batiment, surface_m2, tarif_indicatif_eur, unit_id, libre, usage_propre"),
    supabase
      .from("sr_contrats")
      .select(
        "id, box_id, loyer_mensuel_eur, date_debut, date_fin, periodicite, sr_locataires (id, nom, societe, telephone, email)"
      )
      .not("box_id", "is", null),
    supabase.from("sr_reglements").select("*").eq("periode", periode),
  ]);

  if (boxRes.error) throw new Error(boxRes.error.message);
  if (contratsRes.error) throw new Error(contratsRes.error.message);
  if (reglementsRes.error) throw new Error(reglementsRes.error.message);

  type ContratDetaille = {
    id: string;
    box_id: string | null;
    loyer_mensuel_eur: number;
    date_debut: string | null;
    date_fin: string | null;
    periodicite: Periodicite;
    sr_locataires: {
      id: string;
      nom: string;
      societe: string | null;
      telephone: string | null;
      email: string | null;
    } | null;
  };

  const reglementParContrat = new Map<string, Reglement>();
  for (const r of (reglementsRes.data ?? []) as Reglement[]) {
    reglementParContrat.set(r.contrat_id, r);
  }

  const occupantParBox = new Map<string, { contratId: string; detail: DetailOccupation }>();
  // Le locataire à venir : son bail désigne déjà ce box, le box doit le dire.
  // Quand plusieurs se succèdent, le plus proche l'emporte.
  const aVenirParBox = new Map<string, OccupantAVenir>();

  for (const c of (contratsRes.data ?? []) as unknown as ContratDetaille[]) {
    const l = c.sr_locataires;
    if (!c.box_id || !l) continue;

    if (contratAVenir(periode, c.date_debut, c.date_fin) && c.date_debut) {
      const deja = aVenirParBox.get(c.box_id);
      if (!deja || c.date_debut < deja.date_debut) {
        aVenirParBox.set(c.box_id, {
          contrat_id: c.id,
          locataire_id: l.id,
          nom: l.nom,
          date_debut: c.date_debut,
          loyer_mensuel_eur: c.loyer_mensuel_eur,
        });
      }
      continue;
    }

    // Un box dont la sortie est programmée reste occupé jusqu'à l'échéance.
    if (!contratDuPour(periode, c.date_debut, c.date_fin)) continue;
    occupantParBox.set(c.box_id, {
      contratId: c.id,
      detail: {
        locataire_id: l.id,
        nom: l.nom,
        societe: l.societe,
        telephone: l.telephone,
        email: l.email,
        date_entree: c.date_debut,
        loyer_mensuel_eur: c.loyer_mensuel_eur,
        periodicite: c.periodicite,
        date_fin: c.date_fin,
        reglement: reglementParContrat.get(c.id) ?? null,
      },
    });
  }

  const box: BoxListe[] = (boxRes.data ?? []).map((b) => {
    const occupant = occupantParBox.get(b.id) ?? null;
    const aVenir = aVenirParBox.get(b.id) ?? null;
    return {
      id: b.id,
      numero: b.numero,
      batiment: b.batiment,
      surface_m2: b.surface_m2,
      // Quatre états, pas deux : sans contrat, un box n'est pas pour autant
      // vide, et un box promis n'est pas à louer — voir
      // `lib/suivi/disponibilite.ts`.
      statut: occupant
        ? ("loue" as const)
        : aVenir
          ? ("reserve" as const)
          : ("libre" as const),
      aVenir,
      perso: b.usage_propre,
      libre: b.libre,
      tarif_indicatif_eur: b.tarif_indicatif_eur,
      locataire: occupant?.detail.nom ?? null,
      contrat_id: occupant?.contratId ?? null,
      detail: occupant?.detail ?? null,
    };
  });

  return groupeParBatiment(box);
}

/** L'édition écrit dans `sr_box` : impossible sans base. */
export function boxModifiables(): boolean {
  return !estModeDemo();
}

/** Les bâtiments déjà utilisés, proposés à la saisie d'un nouveau box. */
export async function batimentsConnus(): Promise<string[]> {
  if (estModeDemo()) {
    return [...new Set(parseBoxReferenceCsv(BOX_REFERENCE_CSV).map((b) => b.batiment))].sort(
      (a, b) => a.localeCompare(b, "fr", { numeric: true })
    );
  }
  const supabase = await createClient();
  const { data, error } = await supabase.from("sr_box").select("batiment");
  if (error) throw new Error(error.message);
  return [...new Set((data ?? []).map((b) => b.batiment))].sort((a, b) =>
    a.localeCompare(b, "fr", { numeric: true })
  );
}

/**
 * Comparaison de bâtiments tolérante aux accents et à la casse : le carnet
 * d'encaissement écrit « Bat I » et « Etage », le référentiel « Bât I » et
 * « Étage ». Utilisée uniquement par le mode démo, pour rapprocher les deux
 * jeux de fichiers ; en base, c'est `box_id` qui fait foi.
 */
function normaliseBatiment(valeur: string | null): string {
  return (valeur ?? "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase("fr")
    .trim();
}

function demoBoxListe(): BoxListe[] {
  // Le mode démo part du référentiel fourni par l'exploitant (67 box), et non
  // des seuls box déduits du carnet : sans cela, tous les box seraient occupés
  // et l'affectation d'un locataire n'aurait aucune cible.
  const occupants = new Map<string, { detail: DetailOccupation; loyer: number }>();
  for (const { box, locataire, contrat, loyer } of demoBoxAvecOccupant()) {
    if (!locataire) continue;
    occupants.set(`${normaliseBatiment(box.batiment)}|${box.numero.toLowerCase()}`, {
      loyer,
      detail: {
        locataire_id: locataire.id,
        nom: locataire.nom,
        societe: locataire.societe,
        telephone: locataire.telephone,
        email: locataire.email,
        date_entree: contrat?.date_debut ?? null,
        loyer_mensuel_eur: loyer,
        // Une périodicité sur trois en trimestriel, pour éprouver l'affichage.
        periodicite: loyer % 3 === 0 ? "trimestrielle" : "mensuelle",
        date_fin: null,
        reglement: null,
      },
    });
  }

  const reference = parseBoxReferenceCsv(BOX_REFERENCE_CSV);

  return reference.map((b) => {
    const occupant =
      occupants.get(`${normaliseBatiment(b.batiment)}|${b.numero.toLowerCase()}`) ?? null;
    return {
      id: `${b.batiment}|${b.numero}`,
      // La démo n'a pas de bail futur : aucune réservation à montrer.
      aVenir: null,
      numero: b.numero,
      batiment: b.batiment,
      surface_m2: b.surface_m2,
      statut: occupant ? ("loue" as const) : ("libre" as const),
      // Sans base, rien n'a été confirmé libre : tout box sans contrat est
      // « occupant à identifier », ce qui est justement l'état courant.
      libre: false,
      tarif_indicatif_eur: null,
      locataire: occupant?.detail.nom ?? null,
      contrat_id: null,
      detail: occupant?.detail ?? null,
    };
  });
}

// ---------------------------------------------------------------------------
// Écran Tableau de bord
// ---------------------------------------------------------------------------

/**
 * Chiffre d'affaires encaissé depuis le 1er janvier de l'année demandée.
 *
 * Compté sur les règlements du carnet, avec la même règle que le total du
 * mois (`cumuleEncaisse`) : un mois pointé d'un tap, sans montant saisi, vaut
 * le loyer plein. Les périodes sont des textes `AAAA-MM` de largeur fixe, donc
 * comparables tels quels — pas besoin de convertir en dates.
 */
export async function caDepuisJanvier(annee: number): Promise<number> {
  if (estModeDemo()) return cumuleEncaisse(demoReglementsDeLAnnee(annee));

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_reglements")
    .select("statut, montant_encaisse_eur, sr_contrats (loyer_mensuel_eur)")
    .gte("periode", `${annee}-01`)
    .lte("periode", `${annee}-12`);

  if (error) throw new Error(error.message);

  type ReglementJoint = {
    statut: Reglement["statut"];
    montant_encaisse_eur: number;
    sr_contrats: { loyer_mensuel_eur: number } | null;
  };

  return cumuleEncaisse(
    ((data ?? []) as unknown as ReglementJoint[]).map((r) => ({
      statut: r.statut,
      montant_encaisse_eur: r.montant_encaisse_eur,
      loyer_mensuel_eur: r.sr_contrats?.loyer_mensuel_eur ?? 0,
    }))
  );
}

/** Part des loyers dus restée impayée, mesurée sur le carnet. */
async function tauxImpaye(): Promise<number> {
  if (estModeDemo()) return 0;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sr_taux_impaye");
  if (error) throw new Error(error.message);
  return Number(data) || 0;
}

export async function statsTableauDeBord(periode: string): Promise<StatsTableauDeBord> {
  const { annee } = parsePeriode(periode);
  const [lignes, caAnnuel, charges, taux] = await Promise.all([
    lignesDuMois(periode),
    caDepuisJanvier(annee),
    listeCharges(),
    tauxImpaye(),
  ]);
  const prudence = prudenceReelle(taux);
  const totaux = calculeTotaux(lignes);
  const facturation = resumeFacturation(lignes);

  // La marge se mesure sur les loyers **dus**, non sur l'encaissé : un mois à
  // moitié pointé donnerait un seuil alarmiste alors que rien n'a changé dans
  // la structure du parc.
  const charge = totalCharges(chargesDuMois(charges, periode));
  const marge = margeMensuelle(
    lignes.map((l) => l.loyer_mensuel_eur),
    charge,
    prudence
  );

  const base: StatsTableauDeBord = {
    boxTotal: 0,
    boxLoues: 0,
    boxLibres: 0,
    tauxOccupation: 0,
    boxAvecContrat: lignes.filter((l) => l.box_numero !== null).length,
    loyerMoyen: marge.loyerMoyen,
    margeStructurelle: marge.marge,
    caEncaissable: marge.caEncaissable,
    chargesRetenues: marge.chargesRetenues,
    tauxImpaye: taux,
    boxAvantDeficit: marge.boxAvantDeficit,
    trajectoire: { points: [], margeInitiale: null, margeFinale: null, departsConnus: 0, seuilAtteintLe: null, basculeLe: null },
    aRelouer: [],
    manqueAGagner: 0,
    periode,
    encaisse: totaux.encaisse,
    reste: totaux.reste,
    contratsRegles: totaux.regles,
    contratsTotal: totaux.total,
    annee,
    caAnnuel,
    aFacturer: facturation.aFacturer,
    dejaFacturees: facturation.dejaFacturees,
    montantAFacturer: facturation.montant,
    chargesDuMois: charge,
    chargesCumulees: chargesCumulees(charges, periode),
    impayesMontant: 0,
    impayesClients: 0,
    contratsEnPreavis: 0,
    demandesNouvelles: 0,
    demandesEnAttente: 0,
  };

  if (estModeDemo()) {
    // Sans base, seuls les chiffres du carnet sont réels ; le reste tient du
    // back-office et reste donc à zéro plutôt qu'inventé.
    const box = demoBoxListe();
    return { ...base, boxTotal: box.length, boxLoues: box.length, tauxOccupation: 100 };
  }

  const supabase = await createClient();

  // L'occupation se lit sur le référentiel de l'app (67 box réels), pas sur
  // `units` : celle-ci contient encore 70 lignes « À localiser » issues d'un
  // import, qui gonfleraient le total et écraseraient le taux.
  const [total, loues, aLouer, vides, sorties, impayes, preavis, demandes, attente] =
    await Promise.all([
    supabase.from("sr_box").select("id", { count: "exact", head: true }),
    supabase
      .from("sr_contrats")
      .select("id", { count: "exact", head: true })
      .not("box_id", "is", null)
      .or(`date_fin.is.null,date_fin.gte.${premierJour(periode)}`),
    // Les box réellement proposables : ceux que l'exploitant a déclarés libres.
    // Compter tous les box sans contrat donnerait un centre à moitié vide
    // alors qu'il est plein — 25 d'entre eux attendent seulement d'être
    // rapprochés de leur locataire.
    supabase.from("sr_box").select("id", { count: "exact", head: true }).eq("libre", true),
    // Les box vides eux-mêmes, et non leur seul compte : ils figurent dans la
    // liste de ce qui est à relouer, avec leur tarif.
    supabase
      .from("sr_box")
      .select("id, numero, batiment, tarif_indicatif_eur")
      .eq("libre", true),
    // Les sorties programmées : ce qui va se libérer, et à quel tarif on
    // pourra le remettre sur le marché.
    supabase
      .from("sr_contrats")
      .select(
        "date_debut, date_fin, loyer_mensuel_eur, sr_locataires (nom), sr_box (id, numero, batiment, tarif_indicatif_eur)"
      )
      .not("box_id", "is", null),
    supabase.from("invoices").select("montant_ttc, customer_id").in("statut", ["emise", "en_retard"]),
    supabase.from("contracts").select("id", { count: "exact", head: true }).eq("statut", "en_preavis"),
    supabase
      .from("reservation_requests")
      .select("id", { count: "exact", head: true })
      .eq("statut", "nouvelle"),
    supabase
      .from("reservation_requests")
      .select("id", { count: "exact", head: true })
      .eq("statut", "liste_attente"),
  ]);

  // La trajectoire du seuil se calcule sur **tous** les contrats, rattachés
  // ou non : un locataire sans box payé n'en paie pas moins son loyer.
  const { data: tousContrats, error: erreurTous } = await supabase
    .from("sr_contrats")
    .select("loyer_mensuel_eur, date_debut, date_fin");

  if (erreurTous) throw new Error(erreurTous.message);

  type ContratSeul = {
    loyer_mensuel_eur: number;
    date_debut: string | null;
    date_fin: string | null;
  };

  const HORIZON_MOIS = 6;
  const trajectoire = trajectoireMarge(
    Array.from({ length: HORIZON_MOIS }, (_, i) => {
      const mois = shiftPeriode(periode, i);
      return {
        periode: mois,
        // Le prorata s'applique aussi en projection : un bail qui commence
        // le 13 ne rapporte pas le mois plein cette fois-là.
        loyersDus: ((tousContrats ?? []) as ContratSeul[])
          .filter((c) => contratDuPour(mois, c.date_debut, c.date_fin))
          .map((c) => loyerDuPour(mois, c.loyer_mensuel_eur, c.date_debut).montant),
        charges: totalCharges(chargesDuMois(charges, mois)),
      };
    }),
    prudence
  );

  const boxTotal = total.count ?? 0;
  const boxLoues = loues.count ?? 0;
  const boxLibres = aLouer.count ?? 0;
  const factures = impayes.data ?? [];

  type ContratSortie = {
    date_debut: string | null;
    date_fin: string | null;
    loyer_mensuel_eur: number;
    sr_locataires: { nom: string } | null;
    sr_box: {
      id: string;
      numero: string;
      batiment: string | null;
      tarif_indicatif_eur: number | null;
    } | null;
  };

  type BoxVide = {
    id: string;
    numero: string;
    batiment: string | null;
    tarif_indicatif_eur: number | null;
  };

  const baux = ((sorties.data ?? []) as unknown as ContratSortie[]).filter(
    (c) => c.sr_locataires !== null && c.sr_box !== null
  );

  // Les mois couverts par un bail, box par box : c'est ce qui dit si une
  // sortie a laissé une vraie vacance ou si la case a déjà été reprise.
  const couvertures = baux.map((c) => ({
    boxId: c.sr_box!.id,
    debut: c.date_debut?.slice(0, 7) ?? null,
    fin: c.date_fin?.slice(0, 7) ?? null,
  }));

  // Un box marqué libre mais déjà promis : sa perte est comblée, la carte le
  // dira sans la compter.
  const boxReserves = new Set(
    baux.filter((c) => contratAVenir(periode, c.date_debut, c.date_fin)).map((c) => c.sr_box!.id)
  );

  const lignesARelouer = aRelouer(
    baux
      .filter((c) => c.date_fin !== null)
      .map((c) => ({
        dateFin: c.date_fin!,
        boxId: c.sr_box!.id,
        box: c.sr_box!.numero,
        batiment: c.sr_box!.batiment,
        locataire: c.sr_locataires!.nom,
        loyer: c.loyer_mensuel_eur,
        tarifIndicatif: c.sr_box!.tarif_indicatif_eur,
      })),
    ((vides.data ?? []) as unknown as BoxVide[]).map((b) => ({
      boxId: b.id,
      box: b.numero,
      batiment: b.batiment,
      tarifIndicatif: b.tarif_indicatif_eur,
      reserve: boxReserves.has(b.id),
    })),
    couvertures,
    periode
  );

  return {
    ...base,
    boxTotal,
    boxLoues,
    boxLibres,
    trajectoire,
    aRelouer: lignesARelouer,
    manqueAGagner: manqueAGagner(lignesARelouer),
    // Occupé = tout ce qui n'est pas déclaré libre. Un box dont l'occupant
    // reste à identifier compte comme occupé : c'est l'hypothèse prudente,
    // et la seule qui décrive un centre plein.
    tauxOccupation: boxTotal > 0 ? Math.round(((boxTotal - boxLibres) / boxTotal) * 100) : 0,
    impayesMontant: factures.reduce((somme, f) => somme + f.montant_ttc, 0),
    impayesClients: new Set(factures.map((f) => f.customer_id)).size,
    contratsEnPreavis: preavis.count ?? 0,
    demandesNouvelles: demandes.count ?? 0,
    demandesEnAttente: attente.count ?? 0,
  };
}


// ---------------------------------------------------------------------------
// Rapprochement box ↔ locataire
// ---------------------------------------------------------------------------

/**
 * Les box du back-office proposés au rattachement d'un contrat du carnet.
 *
 * On ne masque pas ceux déjà rattachés : l'exploitant doit voir qu'un box est
 * pris, et par qui, plutôt que de le chercher en vain dans une liste amputée.
 * C'est le bouton de rattachement qui est neutralisé côté interface.
 */
export async function boxRattachables(): Promise<BoxRattachable[]> {
  if (estModeDemo()) return [];

  const supabase = await createClient();

  const [boxRes, contratsRes] = await Promise.all([
    supabase.from("sr_box").select("id, numero, batiment, surface_m2"),
    supabase
      .from("sr_contrats")
      .select("box_id, date_debut, date_fin, sr_locataires (nom)")
      .not("box_id", "is", null),
  ]);

  if (boxRes.error) throw new Error(boxRes.error.message);
  if (contratsRes.error) throw new Error(contratsRes.error.message);

  type ContratJointNom = {
    box_id: string | null;
    date_debut: string | null;
    date_fin: string | null;
    sr_locataires: { nom: string } | null;
  };

  // Un contrat dont la sortie a pris effet ne bloque plus le box : sans ce
  // filtre, un box libéré resterait marqué « pris » et impossible à
  // réattribuer, alors que son occupant est parti.
  //
  // Un bail qui commence le mois prochain le bloque en revanche dès
  // aujourd'hui : le box est promis, et le proposer à quelqu'un d'autre
  // reviendrait à le louer deux fois.
  const periodeCourse = periodeCourante();
  const occupantParBox = new Map<string, string>();
  for (const c of (contratsRes.data ?? []) as unknown as ContratJointNom[]) {
    if (!c.box_id || !c.sr_locataires?.nom) continue;
    if (!contratOccupeOuReserve(periodeCourse, c.date_debut, c.date_fin)) continue;
    occupantParBox.set(c.box_id, c.sr_locataires.nom);
  }

  return (boxRes.data ?? []).map((b) => ({
    box_id: b.id,
    numero: b.numero,
    batiment: b.batiment,
    surface_m2: b.surface_m2,
    dejaRattacheA: occupantParBox.get(b.id) ?? null,
  }));
}


// ---------------------------------------------------------------------------
// Plan interactif
// ---------------------------------------------------------------------------

export type GroupePlan = { batiment: string; boxes: BoxPlan[] };

/**
 * Les box du référentiel mobile, enrichis de la géométrie du plan.
 *
 * La géométrie vit dans `units` (c'est le plan dessiné dans le back-office) et
 * n'est ici que **lue** : l'app mobile ne modifie pas le back-office. Le
 * raccord se fait sur `sr_box.unit_id` — 60 des 67 box aujourd'hui. Les sept
 * autres sont des sous-numéros (2A, 4C, 10bis…) sans unité propre dans le
 * plan : ils restent dans la liste, signalés comme non placés, plutôt que de
 * disparaître silencieusement de l'écran.
 */
export async function planParBatiment(): Promise<GroupePlan[]> {
  if (estModeDemo()) return planDemo();

  const supabase = await createClient();

  const [boxRes, geoRes, contratsRes] = await Promise.all([
    supabase.from("sr_box").select("id, numero, batiment, surface_m2, tarif_indicatif_eur, unit_id, libre, usage_propre"),
    supabase
      .from("units")
      .select("id, floor, pos_x, pos_y, largeur_cm, profondeur_cm, rotation_deg"),
    supabase
      .from("sr_contrats")
      .select("id, box_id, date_debut, date_fin, sr_locataires (nom)")
      .not("box_id", "is", null),
  ]);

  // Le tri des contrats concurrents se fait en mémoire, pas dans la requête :
  // les bornes nulles se comparent mal en SQL et la règle tient en trois
  // lignes testables — voir `occupantsParBox`.

  if (boxRes.error) throw new Error(boxRes.error.message);
  if (geoRes.error) throw new Error(geoRes.error.message);
  if (contratsRes.error) throw new Error(contratsRes.error.message);

  type Geo = {
    id: string;
    floor: UnitFloor;
    pos_x: number | null;
    pos_y: number | null;
    largeur_cm: number | null;
    profondeur_cm: number | null;
    rotation_deg: number;
  };
  type ContratJointNom = {
    id: string;
    box_id: string | null;
    date_debut: string | null;
    date_fin: string | null;
    sr_locataires: { nom: string } | null;
  };

  const geoParUnit = new Map<string, Geo>();
  for (const g of (geoRes.data ?? []) as Geo[]) geoParUnit.set(g.id, g);

  const contratsAvecNom = ((contratsRes.data ?? []) as unknown as ContratJointNom[]).filter(
    (c) => c.sr_locataires?.nom
  );

  const occupantParBox = occupantsParBox(
    contratsAvecNom.map((c) => ({
      box_id: c.box_id,
      date_debut: c.date_debut,
      date_fin: c.date_fin,
      valeur: { nom: c.sr_locataires!.nom, contratId: c.id },
    })),
    dateDuJour()
  );

  // Les box promis : vides aujourd'hui, mais un bail y commence plus tard.
  // Sans eux le plan les montrerait à louer, et on les proposerait deux fois.
  const periodePlan = periodeCourante();
  const reserves = new Set<string>();
  for (const c of contratsAvecNom) {
    if (!c.box_id) continue;
    if (contratAVenir(periodePlan, c.date_debut, c.date_fin)) reserves.add(c.box_id);
  }

  const boxes: BoxPlan[] = (boxRes.data ?? []).map((b) => {
    const geo = b.unit_id ? geoParUnit.get(b.unit_id) ?? null : null;
    const occupant = occupantParBox.get(b.id) ?? null;
    return {
      libre: b.libre,
      reserve: reserves.has(b.id),
      perso: b.usage_propre,
      id: b.id,
      numero: b.numero,
      batiment: b.batiment,
      surface_m2: b.surface_m2,
      occupe: occupant !== null,
      locataire: occupant?.nom ?? null,
      contrat_id: occupant?.contratId ?? null,
      floor: geo?.floor ?? null,
      x: geo?.pos_x ?? null,
      y: geo?.pos_y ?? null,
      largeur: geo?.largeur_cm ?? null,
      profondeur: geo?.profondeur_cm ?? null,
      rotation: geo?.rotation_deg ?? 0,
    };
  });

  return regroupePlan(boxes);
}

function regroupePlan(boxes: BoxPlan[]): GroupePlan[] {
  const parBatiment = new Map<string, BoxPlan[]>();
  for (const b of boxes) {
    const liste = parBatiment.get(b.batiment);
    if (liste) liste.push(b);
    else parBatiment.set(b.batiment, [b]);
  }

  return [...parBatiment.entries()]
    .map(([batiment, liste]) => ({
      batiment,
      boxes: liste.sort((a, b) =>
        a.numero.localeCompare(b.numero, "fr", { numeric: true, sensitivity: "base" })
      ),
    }))
    // Les bâtiments sans aucun box placé passent en dernier : leur onglet
    // n'affiche pas de plan, seulement la liste des box non placés.
    .sort((a, b) => {
      const aPlace = a.boxes.some(estPlace);
      const bPlace = b.boxes.some(estPlace);
      if (aPlace !== bPlace) return aPlace ? -1 : 1;
      return a.batiment.localeCompare(b.batiment, "fr", { numeric: true });
    });
}

/** En démo, les positions relevées du site, sinon une grille de repli. */
function planDemo(): GroupePlan[] {
  const boxes: BoxPlan[] = demoBoxListe().map((b, index) => {
    const colonne = index % 5;
    const rangee = Math.floor(index / 5);
    const geo = POSITIONS_DEMO.get(`${b.batiment}|${b.numero}`);
    return {
      libre: b.libre,
      // La démo n'a pas de bail futur : aucune case réservée à montrer.
      reserve: false,
      id: b.id,
      numero: b.numero,
      batiment: b.batiment ?? "Sans bâtiment",
      surface_m2: b.surface_m2,
      occupe: b.locataire !== null,
      locataire: b.locataire,
      contrat_id: b.contrat_id,
      floor: geo?.floor ?? null,
      x: geo?.x ?? colonne * 350,
      y: geo?.y ?? rangee * 350,
      largeur: geo?.largeur ?? 300,
      profondeur: geo?.profondeur ?? 300,
      rotation: 0,
    };
  });

  return regroupePlan(boxes);
}


// ---------------------------------------------------------------------------
// Demandes de réservation
// ---------------------------------------------------------------------------

/**
 * Les demandes de réservation, à traiter d'abord puis en attente.
 *
 * Le tri vit dans `lib/suivi/demandes.ts` : il n'a rien d'évident, les deux
 * premiers groupes se classant dans des sens opposés.
 */
export async function demandesReservation(): Promise<DemandeReservation[]> {
  // Sans base, l'écran se montre sur des demandes fictives — numéros de la
  // plage réservée aux fictions, adresses en example.org : les composer ne
  // peut atteindre personne.
  // Le tri s'applique aussi à la démo : sans lui, l'écran de démonstration
  // montrait la file dans le désordre, avec le n° 2 au-dessus du n° 1.
  if (estModeDemo()) return trieDemandes(demoDemandes());

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("reservation_requests")
    .select(
      "id, nom, email, telephone, taille_souhaitee, date_souhaitee, message, statut, origine, created_at"
    )
    .order("created_at", { ascending: false });

  if (error) throw new Error(error.message);

  return trieDemandes((data ?? []) as DemandeReservation[]);
}


// ---------------------------------------------------------------------------
// Parc de box
// ---------------------------------------------------------------------------

export type ParcBox = {
  /** Toutes les unités louables du site. */
  total: number;
  /** Confirmées disponibles à la location. */
  vides: number;
  /** Tout le reste : loué, ou occupé par un locataire pas encore rapproché. */
  loues: number;
};

/**
 * Le parc, pour la barre de totaux du carnet.
 *
 * Deux comptes seulement, et c'est voulu : un box est loué ou il est vide.
 * Le fait qu'on sache ou non qui l'occupe intéresse le plan, pas le pointage
 * des loyers.
 */
export async function parcBox(): Promise<ParcBox> {
  if (estModeDemo()) {
    const total = demoBoxListe().length;
    return { total, vides: 0, loues: total };
  }

  const supabase = await createClient();
  const [total, vides] = await Promise.all([
    supabase.from("sr_box").select("id", { count: "exact", head: true }),
    supabase.from("sr_box").select("id", { count: "exact", head: true }).eq("libre", true),
  ]);

  const nb = total.count ?? 0;
  const libres = vides.count ?? 0;
  return { total: nb, vides: libres, loues: Math.max(0, nb - libres) };
}

// ---------------------------------------------------------------------------
// Annuaire des locataires
// ---------------------------------------------------------------------------

/**
 * Tous les locataires du carnet, avec leurs box en cours et leur loyer.
 *
 * L'écran n'apporte aucune donnée nouvelle — tout est déjà atteignable par la
 * liste du mois, la fiche d'un box ou le plan. Il apporte un chemin : partir
 * d'un nom. Deux requêtes suffisent, et le rapprochement se fait en mémoire :
 * 62 locataires et autant de contrats, c'est moins coûteux qu'un aller-retour
 * par locataire.
 */
export async function listeLocataires(): Promise<LocataireAnnuaire[]> {
  const periode = periodeCourante();

  if (estModeDemo()) {
    const parNom = new Map<string, LocataireAnnuaire>();
    for (const ligne of demoLignesMois(periode)) {
      const deja = parNom.get(ligne.locataire_id);
      if (deja) {
        if (ligne.box_numero) deja.box.push(ligne.box_numero);
        deja.loyer += ligne.loyer_mensuel_eur;
        deja.enCours += 1;
        deja.contrats += 1;
        continue;
      }
      parNom.set(ligne.locataire_id, {
        id: ligne.locataire_id,
        nom: ligne.nom,
        societe: ligne.societe,
        telephone: null,
        email: null,
        box: ligne.box_numero ? [ligne.box_numero] : [],
        enCours: 1,
        aVenir: 0,
        loyer: ligne.loyer_mensuel_eur,
        depuis: null,
        partiLe: null,
        contrats: 1,
      });
    }
    // Un locataire sans contrat : l'état existe en vrai — quelqu'un noté à la
    // volée en attendant de lui établir son bail — et c'est le seul que
    // l'écran invite à corriger. La démo doit donc le montrer.
    parNom.set("demo-sans-contrat", {
      id: "demo-sans-contrat",
      nom: "RENOUF Sylvain",
      societe: null,
      telephone: "+33639980877",
      email: null,
      box: [],
      enCours: 0,
      aVenir: 0,
      loyer: 0,
      depuis: null,
      partiLe: null,
      contrats: 0,
    });

    return trieLocataires([...parNom.values()]);
  }

  const supabase = await createClient();

  const [locatairesRes, contratsRes] = await Promise.all([
    supabase
      .from("sr_locataires")
      .select("id, nom, societe, telephone, email, date_entree"),
    supabase
      .from("sr_contrats")
      .select("locataire_id, box_id, loyer_mensuel_eur, date_debut, date_fin, sr_box (numero)"),
  ]);

  if (locatairesRes.error) throw new Error(locatairesRes.error.message);
  if (contratsRes.error) throw new Error(contratsRes.error.message);

  type ContratAnnuaire = {
    locataire_id: string;
    box_id: string | null;
    loyer_mensuel_eur: number;
    date_debut: string | null;
    date_fin: string | null;
    sr_box: { numero: string } | null;
  };

  const contratsParLocataire = new Map<string, ContratAnnuaire[]>();
  for (const c of (contratsRes.data ?? []) as unknown as ContratAnnuaire[]) {
    const liste = contratsParLocataire.get(c.locataire_id);
    if (liste) liste.push(c);
    else contratsParLocataire.set(c.locataire_id, [c]);
  }

  const annuaire = (locatairesRes.data ?? []).map((l) => {
    const contrats = contratsParLocataire.get(l.id) ?? [];
    const enCours = contratsEnCours(contrats, periode);
    // Les baux signés pour plus tard : ils ne paient pas encore, mais leur
    // locataire n'est pas un ancien — voir `etatLocataire`.
    const aVenir = contratsAVenir(contrats, periode);

    // La date de départ n'a de sens qu'une fois tout terminé : tant qu'un
    // contrat court, afficher la fin du précédent laisserait croire à un
    // départ qui n'a pas eu lieu.
    const fins = contrats.map((c) => c.date_fin).filter((d): d is string => d !== null);
    const partiLe =
      enCours.length === 0 && fins.length === contrats.length && fins.length > 0
        ? fins.sort().at(-1)!
        : null;

    const debuts = contrats.map((c) => c.date_debut).filter((d): d is string => d !== null);

    return {
      id: l.id,
      nom: l.nom,
      societe: l.societe,
      telephone: l.telephone,
      email: l.email,
      box: enCours
        .map((c) => c.sr_box?.numero)
        .filter((n): n is string => Boolean(n))
        .sort((a, b) => a.localeCompare(b, "fr", { numeric: true })),
      enCours: enCours.length,
      aVenir: aVenir.length,
      loyer: enCours.reduce((somme, c) => somme + c.loyer_mensuel_eur, 0),
      depuis: debuts.length > 0 ? debuts.sort()[0] : l.date_entree,
      partiLe,
      contrats: contrats.length,
    } satisfies LocataireAnnuaire;
  });

  return trieLocataires(annuaire);
}


// ---------------------------------------------------------------------------
// Envoi groupé des factures
// ---------------------------------------------------------------------------

/** Paramétrage du mail de facture. Null tant que la table est vide. */
export async function parametresMail(): Promise<ParametresMail | null> {
  if (estModeDemo()) return null;

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_mail_parametres")
    .select("expediteur_nom, expediteur_email, repondre_a, copie_email, objet, corps")
    .maybeSingle();

  if (error) throw new Error(error.message);
  return (data as ParametresMail | null) ?? null;
}

/**
 * Qui doit recevoir sa facture pour la période, et qui l'a déjà reçue.
 *
 * On ne retient que les loyers passés en « facturé » : envoyer la facture est
 * le second temps du geste, après l'avoir réclamée. Un loyer déjà encaissé n'a
 * plus de facture à recevoir, un loyer encore « attendu » n'a pas été réclamé.
 */
export async function destinatairesFactures(periode: string): Promise<DestinataireFacture[]> {
  if (estModeDemo()) return [];

  const supabase = await createClient();

  const [contratsRes, reglementsRes, envoisRes] = await Promise.all([
    supabase
      .from("sr_contrats")
      .select(
        "id, date_debut, date_fin, loyer_mensuel_eur, sr_locataires (nom, email), sr_box (numero)"
      ),
    supabase.from("sr_reglements").select("contrat_id, statut").eq("periode", periode),
    supabase
      .from("sr_envois_facture")
      .select("contrat_id")
      .eq("periode", periode)
      .eq("statut", "envoye"),
  ]);

  if (contratsRes.error) throw new Error(contratsRes.error.message);
  if (reglementsRes.error) throw new Error(reglementsRes.error.message);
  if (envoisRes.error) throw new Error(envoisRes.error.message);

  const statuts = new Map<string, string>();
  for (const r of reglementsRes.data ?? []) statuts.set(r.contrat_id, r.statut);

  const expedies = new Set((envoisRes.data ?? []).map((e) => e.contrat_id));

  type ContratJointMail = {
    id: string;
    date_debut: string | null;
    date_fin: string | null;
    loyer_mensuel_eur: number;
    sr_locataires: { nom: string; email: string | null } | null;
    sr_box: { numero: string } | null;
  };

  return ((contratsRes.data ?? []) as unknown as ContratJointMail[])
    .filter((c) => c.sr_locataires !== null)
    .filter((c) => contratDuPour(periode, c.date_debut, c.date_fin))
    .filter((c) => statuts.get(c.id) === "facture")
    .map((c) => ({
      contrat_id: c.id,
      nom: c.sr_locataires!.nom,
      email: c.sr_locataires!.email,
      box: c.sr_box?.numero ?? null,
      // La facture annonce le montant réellement dû : au mois d'entrée, le
      // prorata et non le loyer plein, sans quoi le message contredirait le
      // carnet et la somme réclamée.
      loyer: loyerDuPour(periode, c.loyer_mensuel_eur, c.date_debut).montant,
      dejaEnvoye: expedies.has(c.id),
    }))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" }));
}


// ---------------------------------------------------------------------------
// Affectation : tous les locataires, logés ou non
// ---------------------------------------------------------------------------

/**
 * Les locataires auxquels on peut affecter un box, avec ce qu'ils louent déjà.
 *
 * La version précédente ne listait que les contrats **en attente** de box :
 * un locataire déjà logé y était introuvable, et lui donner un second box
 * impossible. Or c'est précisément le cas qui faussait les loyers —
 * un bail sur deux box replié sur un seul contrat au montant global.
 */
export async function candidatsAffectation(): Promise<CandidatAffectation[]> {
  if (estModeDemo()) {
    // Tous les locataires, logés compris : c'est justement le locataire déjà
    // logé qu'il faut pouvoir retrouver pour lui donner un second box.
    const parLocataireDemo = new Map<string, CandidatAffectation>();
    for (const l of demoLignesMois(periodeCourante())) {
      const candidat = parLocataireDemo.get(l.locataire_id) ?? {
        locataire_id: l.locataire_id,
        nom: l.nom,
        societe: l.societe,
        contrat_libre: null,
        contrats_loges: [],
      };

      if (l.box_numero) {
        candidat.contrats_loges.push({
          contrat_id: l.contrat_id,
          box_numero: l.box_numero,
          loyer_mensuel_eur: l.loyer_mensuel_eur,
        });
      } else if (!candidat.contrat_libre) {
        candidat.contrat_libre = {
          contrat_id: l.contrat_id,
          loyer_mensuel_eur: l.loyer_mensuel_eur,
          date_debut: demoContrat(l.contrat_id)?.date_debut ?? null,
        };
      }

      parLocataireDemo.set(l.locataire_id, candidat);
    }

    return [...parLocataireDemo.values()].sort((a, b) =>
      a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" })
    );
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_contrats")
    .select(
      "id, locataire_id, box_id, loyer_mensuel_eur, date_debut, date_fin, sr_locataires (id, nom, societe), sr_box (numero)"
    );

  if (error) throw new Error(error.message);

  type Joint = {
    id: string;
    box_id: string | null;
    loyer_mensuel_eur: number;
    date_debut: string | null;
    date_fin: string | null;
    sr_locataires: { id: string; nom: string; societe: string | null } | null;
    sr_box: { numero: string } | null;
  };

  const periode = periodeCourante();
  const parLocataire = new Map<string, CandidatAffectation>();

  for (const c of (data ?? []) as unknown as Joint[]) {
    const l = c.sr_locataires;
    if (!l) continue;
    // Un contrat dont la sortie a pris effet ne compte plus : ni comme
    // logement en cours, ni comme contrat en attente de box.
    //
    // Celui qui commence le mois prochain compte, lui : c'est justement le
    // moment où on lui cherche un box. Le filtrer sur le seul mois courant le
    // rendait introuvable dans cette liste le jour de sa signature.
    if (!contratOccupeOuReserve(periode, c.date_debut, c.date_fin)) continue;

    const candidat = parLocataire.get(l.id) ?? {
      locataire_id: l.id,
      nom: l.nom,
      societe: l.societe,
      contrat_libre: null,
      contrats_loges: [],
    };

    if (c.box_id) {
      candidat.contrats_loges.push({
        contrat_id: c.id,
        box_numero: c.sr_box?.numero ?? null,
        loyer_mensuel_eur: c.loyer_mensuel_eur,
      });
    } else if (!candidat.contrat_libre) {
      candidat.contrat_libre = {
        contrat_id: c.id,
        loyer_mensuel_eur: c.loyer_mensuel_eur,
        date_debut: c.date_debut,
      };
    }

    parLocataire.set(l.id, candidat);
  }

  return [...parLocataire.values()].sort((a, b) =>
    a.nom.localeCompare(b.nom, "fr", { sensitivity: "base" })
  );
}


// ---------------------------------------------------------------------------
// Reprise du centre — temporaire (voir lib/suivi/reprise.ts)
// ---------------------------------------------------------------------------

/**
 * Tous les locataires du carnet, avec leurs box et l'avancement de la
 * campagne d'appels.
 *
 * On part de `sr_locataires` et non des contrats : il faut prévenir chaque
 * personne une fois, pas une fois par box — et un locataire saisi à la main
 * pendant la campagne n'a pas encore de contrat du tout.
 */
export async function listeReprise(): Promise<LocataireReprise[]> {
  if (estModeDemo()) {
    return demoLignesMois(periodeCourante()).map((l) => ({
      locataire_id: l.locataire_id,
      nom: l.nom,
      societe: l.societe,
      telephone: null,
      email: null,
      box: l.box_numero ? [l.box_numero] : [],
      etat: { contacte: false, message_laisse: false, note: null },
    }));
  }

  const supabase = await createClient();

  const [locatairesRes, contratsRes, etatsRes] = await Promise.all([
    supabase.from("sr_locataires").select("id, nom, societe, telephone, email"),
    supabase.from("sr_contrats").select("locataire_id, date_debut, date_fin, sr_box (numero)"),
    supabase
      .from("sr_reprise_contacts")
      .select("locataire_id, contacte, message_laisse, note"),
  ]);

  if (locatairesRes.error) throw new Error(locatairesRes.error.message);
  if (contratsRes.error) throw new Error(contratsRes.error.message);
  if (etatsRes.error) throw new Error(etatsRes.error.message);

  type ContratBox = {
    locataire_id: string;
    date_debut: string | null;
    date_fin: string | null;
    sr_box: { numero: string } | null;
  };

  const periode = periodeCourante();
  const boxParLocataire = new Map<string, string[]>();
  for (const c of (contratsRes.data ?? []) as unknown as ContratBox[]) {
    // Un contrat déjà sorti ne dit plus où trouver la personne sur le site.
    if (!c.sr_box?.numero || !contratDuPour(periode, c.date_debut, c.date_fin)) continue;
    const liste = boxParLocataire.get(c.locataire_id);
    if (liste) liste.push(c.sr_box.numero);
    else boxParLocataire.set(c.locataire_id, [c.sr_box.numero]);
  }

  const etats = new Map<string, EtatReprise>();
  for (const e of etatsRes.data ?? []) {
    etats.set(e.locataire_id, {
      contacte: e.contacte,
      message_laisse: e.message_laisse,
      note: e.note,
    });
  }

  return (locatairesRes.data ?? []).map((l) => ({
    locataire_id: l.id,
    nom: l.nom,
    societe: l.societe,
    telephone: l.telephone,
    email: l.email,
    box: (boxParLocataire.get(l.id) ?? []).sort((a, b) =>
      a.localeCompare(b, "fr", { numeric: true })
    ),
    // Aucune ligne d'avancement = personne n'a encore été appelé. L'absence
    // vaut « à contacter », comme l'absence de règlement vaut « attendu ».
    etat: etats.get(l.id) ?? { contacte: false, message_laisse: false, note: null },
  }));
}


// ---------------------------------------------------------------------------
// Charges du centre
// ---------------------------------------------------------------------------

/**
 * Toutes les charges saisies, sans filtre de période : le filtrage se fait
 * dans `lib/suivi/charges.ts`, qui est pur et testé. Le volume l'autorise
 * largement — une exploitation de cette taille compte quelques dizaines de
 * lignes, pas des milliers.
 */
export async function listeCharges(): Promise<Charge[]> {
  if (estModeDemo()) return demoCharges();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_charges")
    .select("id, libelle, montant_eur, categorie, recurrente, periode_debut, periode_fin, note");

  if (error) throw new Error(error.message);

  return (data ?? []).map((c) => ({
    ...c,
    // `numeric` revient en chaîne depuis PostgREST : sans cette conversion,
    // les additions concaténeraient au lieu d'additionner.
    montant_eur: Number(c.montant_eur),
  }));
}


// ---------------------------------------------------------------------------
// Accueil : les loyers du mois en cours
// ---------------------------------------------------------------------------

export type LoyersDuMois = {
  payes: number;
  dus: number;
  percu: number;
  attendu: number;
  nbRetards: number;
  totalRetard: number;
};

/** Mêmes chiffres que le widget : les deux lisent la même fonction en base. */
export async function loyersDuMois(): Promise<LoyersDuMois> {
  if (estModeDemo()) {
    const t = calculeTotaux(await lignesDuMois(periodeCourante()));
    return { payes: t.regles, dus: t.total, percu: t.encaisse, attendu: t.encaisse + t.reste, nbRetards: 3, totalRetard: 420 };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sr_widget_donnees");
  if (error) throw new Error(error.message);
  const d = (data ?? {}) as Record<string, unknown>;
  const n = (cle: string) => Number(d[cle]) || 0;
  return {
    payes: n("payes"), dus: n("dus"), percu: n("percu"), attendu: n("attendu"),
    nbRetards: n("nbRetards"), totalRetard: n("totalRetard"),
  };
}

// ---------------------------------------------------------------------------
// Banque
// ---------------------------------------------------------------------------

/** État de la liaison. Null tant qu'elle n'existe pas. */
export async function etatBanque(): Promise<EtatBanque | null> {
  if (estModeDemo()) {
    return {
      statut: "active", derniere_synchro: new Date().toISOString(), valide_jusqu: null, pret_passe: false,
      soldes: [{ type: "CLBD", montant: 21000, date: null }, { type: "OTHR", montant: 20400, date: null }],
    };
  }
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("sr_banque_etat");
  if (error) throw new Error(error.message);
  return (data as EtatBanque | null) ?? null;
}

/** Virements reçus qui attendent une décision, du plus récent au plus ancien. */
export async function operationsATraiter(): Promise<OperationBanque[]> {
  if (estModeDemo()) return demoOperations();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_operations")
    .select("id, date_operation, montant, payeur, libelle, contrat_ids, periode, statut, motif")
    .in("statut", ["propose", "a_verifier"])
    .order("date_operation", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((o) => ({ ...o, montant: Number(o.montant) })) as OperationBanque[];
}

export async function listeDepenses(): Promise<Depense[]> {
  if (estModeDemo()) return demoDepenses();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_depenses")
    .select("id, date_operation, montant, libelle, categorie, statut, justificatif_url")
    .order("date_operation", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []).map((d) => ({ ...d, montant: Number(d.montant) }));
}

/** Tous les contrats en cours ou à venir, pour rattacher un virement. */
export async function contratsPayables(): Promise<ContratPayable[]> {
  if (estModeDemo()) {
    return (await lignesDuMois(periodeCourante())).map((l) => ({
      id: l.contrat_id, nom: l.nom, loyer: l.loyer_mensuel_eur,
    }));
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sr_contrats")
    .select("id, loyer_mensuel_eur, date_fin, sr_locataires (nom)");
  if (error) throw new Error(error.message);
  type Joint = { id: string; loyer_mensuel_eur: number; date_fin: string | null; sr_locataires: { nom: string } | null };
  // Un locataire sorti peut encore solder un arriéré : six mois de délai.
  const limite = premierJour(shiftPeriode(periodeCourante(), -6));
  return ((data ?? []) as unknown as Joint[])
    .filter((c) => c.sr_locataires && (!c.date_fin || c.date_fin >= limite))
    .map((c) => ({ id: c.id, nom: c.sr_locataires!.nom, loyer: c.loyer_mensuel_eur }))
    .sort((a, b) => a.nom.localeCompare(b.nom, "fr"));
}

function demoOperations(): OperationBanque[] {
  const periode = periodeCourante();
  const base = { date_operation: `${periode}-04`, libelle: null, contrat_ids: [], periode };
  return [
    { ...base, id: "op1", montant: 120, payeur: "MME EXEMPLE CLAIRE", statut: "propose", motif: "Nom et montant exacts" },
    { ...base, id: "op2", montant: 188.5, payeur: null, statut: "a_verifier", motif: "Payeur non reconnu" },
  ];
}

function demoDepenses(): Depense[] {
  const periode = periodeCourante();
  const d = (id: string, jour: string, montant: number, libelle: string, categorie: string | null): Depense => ({
    id, date_operation: `${periode}-${jour}`, montant, libelle, categorie, statut: "a_classer", justificatif_url: null,
  });
  return [
    d("d1", "18", 29.9, "PRLV SEPA OPERATEUR EXEMPLE ECH/181226", "Internet et téléphone"),
    d("d2", "09", 48.2, "FACTURE CARTE DU 081226 BRICO EXEMPLE CARTE 0000", null),
    { ...d("d3", "05", 240, "PRLV SEPA ASSURANCE EXEMPLE ECH/051226", "Assurance"), statut: "classe", justificatif_url: "x" },
    d("d4", "02", 5000, "ECHEANCE PRET 00000", "Crédit"),
  ];
}
