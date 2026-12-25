// Règles de l'écran Banque. Fonctions pures, testables sans base.

import { shiftPeriode } from "@/lib/suivi/period";

export type OperationBanque = {
  id: string;
  date_operation: string;
  montant: number;
  payeur: string | null;
  libelle: string | null;
  contrat_ids: string[];
  periode: string;
  statut: "propose" | "a_verifier";
  motif: string | null;
};

export type Depense = {
  id: string;
  date_operation: string;
  montant: number;
  libelle: string | null;
  categorie: string | null;
  statut: "a_classer" | "classe" | "ignore";
  justificatif_url: string | null;
};

/** Un contrat proposable dans la validation d'un virement. */
export type ContratPayable = { id: string; nom: string; loyer: number };

export type EtatBanque = {
  statut: string;
  derniere_synchro: string | null;
  valide_jusqu: string | null;
  soldes?: Array<{ type: string | null; montant: number; date: string | null }> | null;
  /** L'échéance du prêt est déjà débitée ce mois-ci. */
  pret_passe?: boolean;
};

export type Tresorerie = { apresPret: number; mois: number };

/**
 * Ce qu'il restera une fois le mois payé, et combien de mois de charges cela
 * couvre. La prévision de fin de mois de la banque compte les achats par carte
 * à venir ; l'échéance du prêt s'y ajoute tant qu'elle n'est pas passée.
 */
export function tresorerie(etat: EtatBanque | null, echeance: number, charges: number): Tresorerie | null {
  const solde = (type: string) => etat?.soldes?.find((s) => s.type === type)?.montant;
  const comptable = solde("CLBD") ?? solde("XPCD");
  const prevu = solde("OTHR") ?? comptable;
  if (prevu === undefined || !Number.isFinite(prevu)) return null;
  const dejaComptee =
    etat?.pret_passe === true ||
    (echeance > 0 && comptable !== undefined && comptable - prevu >= echeance);
  const apresPret = prevu - (dejaComptee ? 0 : echeance);
  return { apresPret, mois: charges > 0 ? apresPret / charges : 0 };
}

/** Deux mois de charges : en dessous, la réserve est à reconstituer. */
export const MOIS_DE_RESERVE = 2;

export const CATEGORIES_DEPENSE = [
  "Équipement et entretien",
  "Électricité",
  "Eau",
  "Internet et téléphone",
  "Assurance",
  "Publicité",
  "Fournitures administratives",
  "Repas professionnel",
  "Impôts et taxes",
  "Honoraires",
  "Frais bancaires",
  "Crédit",
  "Acquisition",
  "Compte courant associé",
  "Loyers rendus ou impayés",
] as const;

// La banque fait foi : aucune facture n'est attendue.
const SANS_JUSTIFICATIF = new Set<string>([
  "Frais bancaires",
  "Crédit",
  "Compte courant associé",
  "Loyers rendus ou impayés",
]);

export function justificatifManquant(d: Depense): boolean {
  if (d.justificatif_url || d.statut === "ignore") return false;
  return !(d.categorie && SANS_JUSTIFICATIF.has(d.categorie));
}

/**
 * Le nom utile d'un libellé BNP : le bénéficiaire ou le commerçant, sans les
 * références qui l'entourent.
 */
export function nomDepense(libelle: string | null): string {
  const l = (libelle ?? "").trim();
  const nom =
    /\/BEN (.+?)(?: \/|$)/.exec(l)?.[1] ??
    /^PRLV SEPA (.+?) ECH\//.exec(l)?.[1] ??
    /^FACTURE CARTE DU \d{6} (.+?) CARTE /.exec(l)?.[1] ??
    (l.startsWith("ECHEANCE PRET") ? "Échéance de prêt" : null) ??
    (l.startsWith("COMMISSIONS") ? "Commissions BNP" : null) ??
    (l.startsWith("RETRAIT DAB") ? "Retrait d'espèces" : null) ??
    (l.startsWith("CHEQUE IMPAYE") ? "Chèque impayé" : null) ??
    l;
  return nom.replace(/\s+/g, " ").trim() || "Dépense sans libellé";
}

/** Les virements du mois et du mois suivant d'abord ; le reste est ancien. */
export function separeOperations(
  operations: OperationBanque[],
  periode: string
): { aTraiter: OperationBanque[]; anciennes: OperationBanque[] } {
  const aTraiter: OperationBanque[] = [];
  const anciennes: OperationBanque[] = [];
  for (const o of operations) {
    (o.statut === "propose" || o.periode >= periode ? aTraiter : anciennes).push(o);
  }
  return { aTraiter, anciennes };
}

/** Les mois auxquels un virement peut se rapporter. */
export function moisProposables(dateOperation: string): string[] {
  const mois = dateOperation.slice(0, 7);
  return [-2, -1, 0, 1].map((n) => shiftPeriode(mois, n));
}

const TAILLE_MAX = 10 * 1024 * 1024;
const TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "application/pdf"]);

export function refusJustificatif(f: { type: string; size: number }): string | null {
  if (!TYPES.has(f.type)) return "Choisissez une photo ou un PDF.";
  if (f.size > TAILLE_MAX) return "Ce fichier dépasse 10 Mo.";
  return null;
}
