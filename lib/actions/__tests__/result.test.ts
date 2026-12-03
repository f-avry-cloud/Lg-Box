import { describe, expect, it } from "vitest";

import { echecEcriture, fail, ok } from "@/lib/actions/result";

describe("echecEcriture", () => {
  it("laisse passer une écriture qui a touché une ligne", () => {
    expect(echecEcriture({ data: [{ id: "x" }], error: null }, "absent")).toBeNull();
  });

  it("rapporte l'erreur de la base quand il y en a une", () => {
    const r = echecEcriture({ data: null, error: { message: "colonne inconnue" } }, "absent");
    expect(r).toEqual(fail("colonne inconnue"));
  });

  it("rattrape l'écriture refusée en silence", () => {
    // Le cas qui comptait : RLS ne renvoie pas d'erreur, elle ne touche
    // aucune ligne. Sans ce contrôle, l'écran annonçait « enregistré ».
    expect(echecEcriture({ data: [], error: null }, "Box introuvable.")).toEqual(
      fail("Box introuvable.")
    );
  });

  it("traite une absence de données comme un échec", () => {
    expect(echecEcriture({ data: null, error: null }, "Rien à modifier.")).toEqual(
      fail("Rien à modifier.")
    );
  });

  it("garde ok distinct d'un échec", () => {
    expect(ok.success).toBe(true);
    expect(fail("x").success).toBe(false);
  });
});
