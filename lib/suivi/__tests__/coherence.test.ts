import { describe, expect, it } from "vitest";

import { contratDuPour } from "@/lib/suivi/contrat";
import { contratsEnCours, etatLocataire, type LocataireAnnuaire } from "@/lib/suivi/locataires";

/**
 * Les règles de cohérence que l'incident LE GOFF a mises au jour.
 *
 * Un locataire de deux box rend l'un des deux. Le carnet n'offrait que
 * « détacher », qui retire la case et laisse le contrat réclamer son loyer :
 * le locataire se retrouvait à devoir 460 € pour un seul box.
 *
 * Ces tests fixent ce que doivent dire les fonctions de lecture une fois le
 * bon geste posé — clore, et non détacher.
 */
describe("cohérence contrat / box / loyer", () => {
  const bail = (debut: string | null, fin: string | null, box: string | null = "7") => ({
    box_id: box,
    date_debut: debut,
    date_fin: fin,
  });

  it("un contrat clos cesse d'être dû le mois suivant", () => {
    // La sortie se pose au dernier jour du mois : décembre reste dû entier,
    // janvier ne l'est plus.
    expect(contratDuPour("2026-12", "2026-08-01", "2026-12-31")).toBe(true);
    expect(contratDuPour("2027-01", "2026-08-01", "2026-12-31")).toBe(false);
  });

  it("détacher le box ne suffit pas à faire taire le loyer", () => {
    // Le cœur de l'incident : sans date de fin, le contrat reste dû même
    // sans box. C'est pourquoi « détacher » et « clore » sont deux gestes.
    const detacheSeulement = bail("2026-08-01", null, null);
    expect(contratDuPour("2027-01", detacheSeulement.date_debut, detacheSeulement.date_fin)).toBe(
      true
    );
  });

  it("ne garde en cours que les baux qui courent à la période", () => {
    const contrats = [
      bail("2026-08-01", null, "7"),
      bail("2026-08-01", "2026-12-31", null),
    ];
    expect(contratsEnCours(contrats, "2026-12")).toHaveLength(2);
    expect(contratsEnCours(contrats, "2027-01")).toHaveLength(1);
  });

  it("laisse le locataire actif tant qu'un seul de ses deux baux court", () => {
    // Rendre un box sur deux ne fait pas de quelqu'un un ancien locataire.
    const locataire: LocataireAnnuaire = {
      id: "l1",
      nom: "LE GOFF Jean-Claude",
      societe: null,
      telephone: null,
      email: null,
      box: ["7"],
      enCours: 1,
      aVenir: 0,
      loyer: 260,
      depuis: "2026-08-01",
      partiLe: null,
      contrats: 2,
    };
    expect(etatLocataire(locataire)).toBe("actif");
  });

  it("archive le locataire une fois tous ses baux clos", () => {
    const parti: LocataireAnnuaire = {
      id: "l1",
      nom: "LE GOFF Jean-Claude",
      societe: null,
      telephone: null,
      email: null,
      box: [],
      enCours: 0,
      aVenir: 0,
      loyer: 0,
      depuis: "2026-08-01",
      partiLe: "2026-12-31",
      contrats: 2,
    };
    expect(etatLocataire(parti)).toBe("archive");
  });
});
