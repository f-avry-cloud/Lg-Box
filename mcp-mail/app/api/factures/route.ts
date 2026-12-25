import { createHash } from "node:crypto";
import { z } from "zod";
import { genererFacture, message, nomFichier } from "@/lib/facture";
import { envoyerDirect, pieceJointe, type Issue } from "@/lib/mail";

export const runtime = "nodejs";
export const maxDuration = 60;

// La facture vient toujours de la base LG BOX, jamais de la demande : celle-ci
// n'apporte qu'un ticket à usage unique.
const BASE = "https://hesuunwaputjlvyensfx.supabase.co/rest/v1/rpc/";
const CLE_PUBLIQUE = "sb_publishable_t-2B3yASpkwk5u1drrjD-Q_jHAnl0G6";

const Mois = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);

const Contenu = z.object({
  numero: z.string().regex(/^LGBOX\/[A-Z]+\d{2,}$/),
  periode: Mois,
  mois: z.array(Mois).min(1).max(12).optional(),
  emission: z.string().min(1).optional(),
  echeance: z.string().min(1).optional(),
  fichier: z.string().regex(/^[\w-]+\.pdf$/).optional(),
  objet: z.string().min(1).max(200).optional(),
  // RIB repris d'un mail déjà envoyé ; l'empreinte garantit que c'est le bon.
  rib: z.object({ uid: z.number().int().positive(), nom: z.string().min(1), sha256: z.string().length(64) }).optional(),
  essai: z.boolean(),
  client: z.object({ nom: z.string().min(1), lignes: z.array(z.string()).max(8) }),
  designation: z.string().min(1),
  montant: z.number().positive(),
  destinataires: z.array(z.email()).min(1).max(5),
  texte: z.string().min(1),
});

async function base(fonction: string, corps: object): Promise<unknown> {
  const r = await fetch(BASE + fonction, {
    method: "POST",
    headers: { apikey: CLE_PUBLIQUE, "Content-Type": "application/json" },
    body: JSON.stringify(corps),
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!r.ok) throw new Error(`Base LG BOX : ${r.status}`);
  return r.json();
}

export async function POST(req: Request): Promise<Response> {
  const ticket = req.headers.get("x-ticket") ?? "";
  if (!/^[0-9a-f]{48}$/.test(ticket)) return Response.json({ erreur: "Non autorisé" }, { status: 401 });

  const pris = await base("sr_facture_prendre", { p_ticket: ticket }).catch(() => undefined);
  if (pris === undefined) return Response.json({ erreur: "Base injoignable" }, { status: 502 });
  if (!pris) return Response.json({ erreur: "Non autorisé" }, { status: 401 });

  let issue: Issue;
  try {
    const { rib: source, objet, ...f } = Contenu.parse(pris);
    const rib = source && (await pieceJointe("Sent", source.uid, source.nom));
    if (rib && createHash("sha256").update(rib).digest("hex") !== source?.sha256) throw new Error("RIB inattendu");
    const mail = message(f.texte, f.periode);
    issue = await envoyerDirect(
      {
        messageId: `<facture-${f.numero.replace("/", "-")}@lg-box.fr>`,
        a: f.destinataires,
        objet: objet ?? mail.objet,
        texte: mail.texte,
        piece: { nom: nomFichier(f), contenu: await genererFacture({ ...f, rib }) },
      },
      f.essai,
    );
  } catch (e) {
    console.error("Facture non préparée", e instanceof Error ? e.name : "");
    issue = { statut: "a_envoyer", detail: "La facture n'a pas pu être préparée" };
  }

  const note = () => base("sr_facture_resultat", { p_ticket: ticket, p_statut: issue.statut, p_detail: issue.detail ?? null });
  // Sans réponse, la facture reste « en cours », donc jamais renvoyée seule.
  await note().catch(note).catch(() => console.error("Résultat non enregistré"));
  return Response.json({ statut: issue.statut });
}
