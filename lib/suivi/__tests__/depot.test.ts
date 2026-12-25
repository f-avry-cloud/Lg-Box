import { expect, it } from "vitest";
import { deposer, typeReel } from "../../../supabase/functions/justificatif/depot";

const env = { urlBase: "https://b", cleService: "s" };
const pdf = new TextEncoder().encode("%PDF-1.4 x");
const req = (corps: Uint8Array, ticket = "a".repeat(48)) =>
  new Request("https://b/f", { method: "POST", headers: { "x-ticket": ticket }, body: corps as BodyInit });
const faux = (ticketOk = true, libre = true) => {
  const appels: string[] = [];
  const f = (async (u: string, i: RequestInit) => {
    appels.push(`${i.method} ${u}`);
    if (u.includes("sr_depots")) return Response.json(ticketOk ? [{ depense_id: "d1" }] : []);
    if (u.includes("sr_depenses")) return Response.json(libre ? [{}] : []);
    return Response.json({});
  }) as unknown as typeof fetch;
  return { f, appels };
};

it("range le PDF et le lie à la dépense du ticket", async () => {
  const { f, appels } = faux();
  expect((await deposer(req(pdf), env, f, 5)).status).toBe(200);
  expect(appels[1]).toBe("POST https://b/storage/v1/object/documents/depenses/d1/5.pdf");
});
it("refuse un ticket mal formé sans rien appeler, et un ticket déjà utilisé", async () => {
  const a = faux();
  expect((await deposer(req(pdf, "x"), env, a.f)).status).toBe(401);
  expect(a.appels).toEqual([]);
  const b = faux(false);
  expect((await deposer(req(pdf), env, b.f)).status).toBe(401);
  expect(b.appels).toHaveLength(1);
});
it("refuse un autre type de fichier et n'écrase aucun justificatif", async () => {
  expect(typeReel(new TextEncoder().encode("<html>"))).toBeNull();
  expect((await deposer(req(new TextEncoder().encode("<html>")), env, faux().f)).status).toBe(415);
  const { f, appels } = faux(true, false);
  expect((await deposer(req(pdf), env, f)).status).toBe(409);
  expect(appels.at(-1)).toContain("DELETE");
});
