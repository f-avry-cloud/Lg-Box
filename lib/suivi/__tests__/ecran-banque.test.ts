import { describe, expect, it } from "vitest";

import {
  justificatifManquant,
  moisProposables,
  nomDepense,
  refusJustificatif,
  separeOperations,
  tresorerie,
  type Depense,
  type OperationBanque,
} from "@/lib/suivi/banque";

const depense = (p: Partial<Depense>): Depense => ({
  id: "1", date_operation: "2026-11-02", montant: 10, libelle: null, categorie: null,
  statut: "a_classer", justificatif_url: null, ...p,
});
const op = (p: Partial<OperationBanque>): OperationBanque => ({
  id: "1", date_operation: "2026-12-01", montant: 100, payeur: null, libelle: null,
  contrat_ids: [], periode: "2026-12", statut: "a_verifier", motif: null, ...p,
});

describe("nomDepense", () => {
  it.each([
    ["VIREMENT SEPA EMIS /MOTIF FACTURE 12 /BEN DUPONT CONSEIL /REFDO /REF", "DUPONT CONSEIL"],
    ["PRLV SEPA EXEMPLE EAU ECH/250926 ID EMETTEUR/FR00", "EXEMPLE EAU"],
    ["FACTURE CARTE DU 090926 BRICO VILLE CARTE 4974XXXXXXXX0000", "BRICO VILLE"],
    ["ECHEANCE PRET 00000 00000000", "Échéance de prêt"],
    ["RETRAIT DAB 19/09/26 11H18", "Retrait d'espèces"],
    ["AUTRE CHOSE", "AUTRE CHOSE"],
    [null, "Dépense sans libellé"],
  ])("%s", (libelle, attendu) => expect(nomDepense(libelle)).toBe(attendu));
});

describe("justificatifManquant", () => {
  it("réclame une facture, sauf quand la banque fait foi", () => {
    expect(justificatifManquant(depense({ categorie: "Eau" }))).toBe(true);
    expect(justificatifManquant(depense({}))).toBe(true);
    expect(justificatifManquant(depense({ categorie: "Crédit" }))).toBe(false);
    expect(justificatifManquant(depense({ statut: "ignore" }))).toBe(false);
    expect(justificatifManquant(depense({ justificatif_url: "x" }))).toBe(false);
  });
});

it("garde devant les virements récents et tout ce qui est proposé", () => {
  const r = separeOperations(
    [op({ id: "a" }), op({ id: "b", periode: "2026-11" }), op({ id: "c", periode: "2026-11", statut: "propose" })],
    "2026-12"
  );
  expect(r.aTraiter.map((o) => o.id)).toEqual(["a", "c"]);
  expect(r.anciennes.map((o) => o.id)).toEqual(["b"]);
});

it("propose le mois suivant, y compris en changeant d'année", () => {
  expect(moisProposables("2026-12-24")).toEqual(["2026-10", "2026-11", "2026-12", "2027-01"]);
});

it("refuse un fichier trop lourd ou d'un autre type", () => {
  expect(refusJustificatif({ type: "image/jpeg", size: 1000 })).toBeNull();
  expect(refusJustificatif({ type: "text/html", size: 10 })).not.toBeNull();
  expect(refusJustificatif({ type: "application/pdf", size: 11 * 1024 * 1024 })).not.toBeNull();
});

describe("tresorerie", () => {
  const etat = (prevu: number, pret_passe = false) => ({
    statut: "active", derniere_synchro: null, valide_jusqu: null, pret_passe,
    soldes: [{ type: "CLBD", montant: 20000, date: null }, { type: "OTHR", montant: prevu, date: null }],
  });
  it("retire l'échéance tant qu'elle n'est pas passée", () => {
    expect(tresorerie(etat(19500), 5000, 7250)).toEqual({ apresPret: 14500, mois: 2 });
    expect(tresorerie(etat(19500, true), 5000, 7250)?.apresPret).toBe(19500);
  });
  it("ne la retire pas deux fois si la banque l'a déjà comptée", () => {
    expect(tresorerie(etat(14400), 5000, 7000)?.apresPret).toBe(14400);
  });
  it("ne devine rien sans solde", () => {
    expect(tresorerie(null, 5000, 7000)).toBeNull();
    expect(tresorerie({ ...etat(0), soldes: null }, 5000, 7000)).toBeNull();
  });
});
