// Reçoit une facture et la range avec la dépense désignée par le ticket.
// Sans ticket valable, rien n'est lu ni écrit.
export type Env = { urlBase: string; cleService: string };

const MAX = 10 * 1024 * 1024;

/** Le type se lit dans le fichier, pas dans ce que l'expéditeur annonce. */
export function typeReel(o: Uint8Array): { ext: string; mime: string } | null {
  const debut = (...octets: number[]) => octets.every((b, i) => o[i] === b);
  if (debut(0x25, 0x50, 0x44, 0x46)) return { ext: "pdf", mime: "application/pdf" };
  if (debut(0xff, 0xd8, 0xff)) return { ext: "jpg", mime: "image/jpeg" };
  if (debut(0x89, 0x50, 0x4e, 0x47)) return { ext: "png", mime: "image/png" };
  return null;
}

const rep = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

export async function deposer(req: Request, env: Env, f: typeof fetch = fetch, maintenant = Date.now()): Promise<Response> {
  if (req.method !== "POST") return rep({ erreur: "Méthode non autorisée" }, 405);
  const ticket = req.headers.get("x-ticket") ?? "";
  if (!/^[0-9a-f]{48}$/.test(ticket)) return rep({ erreur: "Ticket refusé" }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return rep({ erreur: "Fichier trop lourd" }, 413);

  const cle = { apikey: env.cleService, Authorization: `Bearer ${env.cleService}` };
  const base = (chemin: string, methode: string, corps: unknown) =>
    f(`${env.urlBase}/rest/v1/${chemin}`, {
      method: methode, body: JSON.stringify(corps),
      headers: { ...cle, "Content-Type": "application/json", Prefer: "return=representation" },
    });

  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ticket));
  const empreinte = [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("");
  // Filtre et consommation en une requête : un ticket ne sert qu'une fois.
  const pris = await base(
    `sr_depots?empreinte=eq.${empreinte}&utilise_le=is.null&expire=gt.${new Date(maintenant).toISOString()}`,
    "PATCH", { utilise_le: new Date(maintenant).toISOString() },
  );
  const [depot] = pris.ok ? await pris.json() : [];
  if (!depot) return rep({ erreur: "Ticket refusé" }, 401);

  const octets = new Uint8Array(await req.arrayBuffer());
  if (octets.length > MAX) return rep({ erreur: "Fichier trop lourd" }, 413);
  const type = typeReel(octets);
  if (!type) return rep({ erreur: "Ni PDF, ni JPEG, ni PNG" }, 415);

  const objet = `documents/depenses/${depot.depense_id}/${maintenant}.${type.ext}`;
  const envoi = await f(`${env.urlBase}/storage/v1/object/${objet}`, {
    method: "POST", headers: { ...cle, "Content-Type": type.mime }, body: octets,
  });
  if (!envoi.ok) return rep({ erreur: "Rangement impossible" }, 502);

  const lie = await base(`sr_depenses?id=eq.${depot.depense_id}&justificatif_url=is.null`, "PATCH", {
    justificatif_url: objet.slice("documents/".length), statut: "classe",
  });
  const lignes = lie.ok ? await lie.json() : [];
  if (lignes.length !== 1) {
    await f(`${env.urlBase}/storage/v1/object/${objet}`, { method: "DELETE", headers: cle });
    return rep({ erreur: "Dépense déjà justifiée" }, 409);
  }
  return rep({ range: true, taille: octets.length });
}
