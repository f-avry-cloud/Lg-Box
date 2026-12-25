import { ImapFlow, type FetchMessageObject, type MessageStructureObject } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";
import { extractText, getDocumentProxy } from "unpdf";

const HOTE = "ssl0.ovh.net";
const MAX_TEXTE = 20_000;
const MAX_SOURCE = 10 * 1024 * 1024;

/** Erreur dont le message peut être montré tel quel. */
export class ErreurMail extends Error {}

function identifiants() {
  const user = process.env.IMAP_USER;
  const pass = process.env.IMAP_PASS;
  if (!user || !pass) throw new ErreurMail("IMAP_USER ou IMAP_PASS n'est pas configurée sur le serveur.");
  return { user, pass };
}

/** Ouvre une connexion IMAP pour un seul appel et la referme dans tous les cas. */
async function avecImap<T>(action: (client: ImapFlow) => Promise<T>): Promise<T> {
  const client = new ImapFlow({
    host: HOTE,
    port: 993,
    secure: true,
    auth: identifiants(),
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
  // Sans écouteur, une coupure réseau ferait tomber le processus.
  client.on("error", () => {});
  try {
    try {
      await client.connect();
    } catch (e) {
      if ((e as { authenticationFailed?: boolean }).authenticationFailed) {
        throw new ErreurMail("Identifiants de messagerie refusés par OVH.");
      }
      throw new ErreurMail("Connexion au serveur de messagerie impossible.");
    }
    return await action(client);
  } finally {
    if (client.usable) await client.logout().catch(() => {});
    client.close();
  }
}

/** Ouvre un dossier en lecture seule (EXAMINE) : rien n'est marqué comme lu. */
async function dansDossier<T>(client: ImapFlow, dossier: string, action: () => Promise<T>): Promise<T> {
  const dossiers = (await client.list()).map((d) => d.path);
  if (dossier.toUpperCase() !== "INBOX" && !dossiers.includes(dossier)) {
    throw new ErreurMail(`Dossier introuvable. Dossiers disponibles : ${dossiers.join(", ")}`);
  }
  const verrou = await client.getMailboxLock(dossier, { readOnly: true });
  try {
    return await action();
  } finally {
    verrou.release();
  }
}

async function dossierSpecial(client: ImapFlow, role: "\\Drafts" | "\\Sent") {
  return (await client.list()).find((d) => d.specialUse === role)?.path;
}

type Adresses = { name?: string; address?: string }[] | undefined;
const adresses = (liste: Adresses) =>
  (liste ?? []).map((a) => (a.name ? `${a.name} <${a.address ?? ""}>` : (a.address ?? "")));
const nues = (liste: Adresses) => (liste ?? []).flatMap((a) => (a.address ? [a.address] : []));

function resume(m: FetchMessageObject) {
  return {
    uid: m.uid,
    date: m.envelope?.date ? new Date(m.envelope.date).toISOString() : null,
    de: adresses(m.envelope?.from),
    a: adresses(m.envelope?.to),
    objet: m.envelope?.subject ?? "",
    lu: m.flags?.has("\\Seen") ?? false,
  };
}

const APERCU = { uid: true, envelope: true, flags: true } as const;

export function listerMails(dossier: string, limite: number) {
  return avecImap((client) =>
    dansDossier(client, dossier, async () => {
      const total = client.mailbox ? client.mailbox.exists : 0;
      if (!total) return { dossier, total, mails: [] };
      const mails = await client.fetchAll(`${Math.max(1, total - limite + 1)}:*`, APERCU);
      return { dossier, total, mails: mails.map(resume).reverse() };
    }),
  );
}

export interface Criteres {
  expediteur?: string;
  objet?: string;
  texte?: string;
  depuis?: string;
  jusqu_au?: string;
}

export function chercherMails(dossier: string, c: Criteres, limite: number) {
  // BEFORE exclut le jour indiqué : on vise le lendemain pour l'inclure.
  const lendemain = c.jusqu_au ? new Date(Date.parse(c.jusqu_au) + 86_400_000) : undefined;
  return avecImap((client) =>
    dansDossier(client, dossier, async () => {
      const uids = await client.search(
        {
          ...(c.expediteur && { from: c.expediteur }),
          ...(c.objet && { subject: c.objet }),
          ...(c.texte && { text: c.texte }),
          ...(c.depuis && { since: new Date(c.depuis) }),
          ...(lendemain && { before: lendemain }),
        },
        { uid: true },
      );
      if (!uids) throw new ErreurMail("La recherche a été refusée par le serveur de messagerie.");
      if (!uids.length) return { dossier, total: 0, mails: [] };
      const derniers = [...uids].sort((a, b) => a - b).slice(-limite);
      const mails = await client.fetchAll(derniers.join(","), APERCU, { uid: true });
      return { dossier, total: uids.length, mails: mails.map(resume).sort((a, b) => b.uid - a.uid) };
    }),
  );
}

function piecesJointes(noeud: MessageStructureObject | undefined): string[] {
  if (!noeud) return [];
  if (noeud.childNodes?.length) return noeud.childNodes.flatMap(piecesJointes);
  const nom = noeud.dispositionParameters?.filename ?? noeud.parameters?.name;
  return nom || noeud.disposition === "attachment" ? [nom ?? `(sans nom, ${noeud.type})`] : [];
}

async function charger(client: ImapFlow, uid: number) {
  const m = await client.fetchOne(
    String(uid),
    { ...APERCU, bodyStructure: true, size: true, source: { maxLength: MAX_SOURCE } },
    { uid: true },
  );
  if (!m || !m.source) throw new ErreurMail("Aucun mail avec cet UID dans ce dossier.");
  const contenu = await simpleParser(m.source, {
    skipTextToHtml: true,
    skipImageLinks: true,
    maxHtmlLengthToParse: 2_000_000,
  });
  return { m, contenu, texte: contenu.text ?? "" };
}

export function lireMail(dossier: string, uid: number) {
  return avecImap((client) =>
    dansDossier(client, dossier, async () => {
      const { m, texte } = await charger(client, uid);
      return {
        dossier,
        ...resume(m),
        cc: adresses(m.envelope?.cc),
        repondre_a: adresses(m.envelope?.replyTo),
        pieces_jointes: piecesJointes(m.bodyStructure),
        tronque: texte.length > MAX_TEXTE || (m.size ?? 0) > MAX_SOURCE,
        texte: texte.slice(0, MAX_TEXTE),
      };
    }),
  );
}

const MAX_PIECE = 10 * 1024 * 1024;
/** Seule destination possible d'une pièce jointe : le rangement de LG BOX. */
const RANGEMENT = "https://hesuunwaputjlvyensfx.supabase.co/functions/v1/justificatif";

export async function pieceJointe(dossier: string, uid: number, nom: string) {
  return avecImap((client) =>
    dansDossier(client, dossier, async () => {
      const { m, contenu } = await charger(client, uid);
      if ((m.size ?? 0) > MAX_SOURCE) throw new ErreurMail("Mail trop lourd : ouvrir la pièce depuis la messagerie.");
      const trouvees = contenu.attachments.filter((p) => p.filename === nom);
      if (trouvees.length !== 1) {
        const noms = contenu.attachments.map((p) => p.filename ?? "(sans nom)").join(", ");
        throw new ErreurMail(`Pièce jointe introuvable ou en double. Pièces du mail : ${noms || "aucune"}`);
      }
      const { content } = trouvees[0];
      if (content.length > MAX_PIECE) throw new ErreurMail("Pièce jointe de plus de 10 Mo.");
      return content;
    }),
  );
}

export async function lirePieceJointe(dossier: string, uid: number, nom: string) {
  const contenu = await pieceJointe(dossier, uid, nom);
  if (contenu.subarray(0, 4).toString("latin1") !== "%PDF") {
    throw new ErreurMail("Seul le texte des PDF peut être lu.");
  }
  const lu = await getDocumentProxy(new Uint8Array(contenu))
    .then((pdf) => extractText(pdf, { mergePages: true }))
    .catch(() => {
      throw new ErreurMail("Ce PDF ne s'ouvre pas (protégé ou abîmé).");
    });
  return { nom, pages: lu.totalPages, tronque: lu.text.length > MAX_TEXTE, texte: lu.text.slice(0, MAX_TEXTE) };
}

/** Range une pièce avec la dépense que désigne le ticket, et nulle part ailleurs. */
export async function rangerPieceJointe(dossier: string, uid: number, nom: string, ticket: string) {
  const contenu = await pieceJointe(dossier, uid, nom);
  const r = await fetch(RANGEMENT, {
    method: "POST",
    headers: { "x-ticket": ticket, "Content-Type": "application/octet-stream" },
    body: new Uint8Array(contenu),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  }).catch(() => null);
  if (!r) throw new ErreurMail("Le rangement ne répond pas. Vérifier la dépense avant de réessayer.");
  const j = (await r.json().catch(() => ({}))) as { erreur?: string; taille?: number };
  if (!r.ok) throw new ErreurMail(`Rangement refusé : ${j.erreur ?? r.status}`);
  return { nom, range: true, taille: j.taille };
}

export interface Brouillon {
  a?: string[];
  cc?: string[];
  objet?: string;
  texte: string;
  repondre_a_uid?: number;
  dossier: string;
}

export function creerBrouillon(b: Brouillon) {
  return avecImap(async (client) => {
    const dossierBrouillons = await dossierSpecial(client, "\\Drafts");
    if (!dossierBrouillons) throw new ErreurMail("Dossier Brouillons introuvable.");

    let a = b.a ?? [];
    let objet = b.objet ?? "";
    let texte = b.texte;
    let fil: { inReplyTo?: string; references?: string[] } = {};

    if (b.repondre_a_uid !== undefined) {
      const uid = b.repondre_a_uid;
      const { m, contenu, texte: cite } = await dansDossier(client, b.dossier, () => charger(client, uid));
      if (!a.length) a = nues(m.envelope?.replyTo?.length ? m.envelope.replyTo : m.envelope?.from);
      if (!objet) {
        const origine = m.envelope?.subject ?? "";
        objet = /^\s*re\s*:/i.test(origine) ? origine : `Re: ${origine}`;
      }
      if (contenu.messageId) {
        fil = {
          inReplyTo: contenu.messageId,
          references: [...[contenu.references ?? []].flat(), contenu.messageId],
        };
      }
      const date = m.envelope?.date
        ? new Date(m.envelope.date).toLocaleString("fr-FR", {
            timeZone: "Europe/Paris",
            dateStyle: "long",
            timeStyle: "short",
          })
        : "";
      const citation = cite.slice(0, MAX_TEXTE).trimEnd().replace(/^/gm, "> ");
      texte += `\n\nLe ${date}, ${adresses(m.envelope?.from).join(", ")} a écrit :\n${citation}\n`;
    }

    // Transport en mémoire : compose le message, n'ouvre aucune connexion.
    const { message } = await nodemailer
      .createTransport({ streamTransport: true, buffer: true, newline: "windows" })
      .sendMail({ from: identifiants().user, to: a, cc: b.cc, subject: objet, text: texte, ...fil });

    const depot = await client.append(dossierBrouillons, message as Buffer, ["\\Draft", "\\Seen"]);
    if (!depot) throw new ErreurMail("Le serveur a refusé le dépôt du brouillon.");
    return { dossier: dossierBrouillons, uid: depot.uid ?? null, a, cc: b.cc ?? [], objet };
  });
}

/** Retire l'en-tête Bcc pour ne pas révéler les destinataires en copie cachée. */
function sansBcc(source: Buffer): Buffer {
  const brut = source.toString("latin1");
  const fin = brut.search(/\r?\n\r?\n/);
  const entetes = (fin < 0 ? brut : brut.slice(0, fin)).replace(/^bcc:.*(?:\r?\n[ \t].*)*(?:\r?\n|$)/gim, "");
  return Buffer.from(entetes + (fin < 0 ? "" : brut.slice(fin)), "latin1");
}

const normaliser = (liste: string[]) => [...new Set(liste.map((x) => x.trim().toLowerCase()))].sort();

const connexionSmtp = () =>
  nodemailer.createTransport({
    host: HOTE,
    port: 465,
    secure: true,
    auth: identifiants(),
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });

export function envoyerBrouillon(uid: number, destinataires: string[], objet: string) {
  return avecImap(async (client) => {
    const brouillons = await dossierSpecial(client, "\\Drafts");
    const envoyes = await dossierSpecial(client, "\\Sent");
    if (!brouillons) throw new ErreurMail("Dossier Brouillons introuvable.");
    if (!envoyes) throw new ErreurMail("Dossier Envoyés introuvable : envoi annulé, aucun double ne pourrait être détecté.");

    const m = await dansDossier(client, brouillons, () =>
      client.fetchOne(String(uid), { envelope: true, source: true }, { uid: true }),
    );
    if (!m || !m.source) throw new ErreurMail("Aucun brouillon avec cet UID.");

    // Ce que l'utilisateur a approuvé doit être exactement ce qui part.
    const e = m.envelope;
    const reels = normaliser([...nues(e?.to), ...nues(e?.cc), ...nues(e?.bcc)]);
    if (!reels.length) throw new ErreurMail("Ce brouillon n'a aucun destinataire.");
    if (reels.join() !== normaliser(destinataires).join() || (e?.subject ?? "").trim() !== objet.trim()) {
      throw new ErreurMail(
        `Envoi annulé : les destinataires ou l'objet ne correspondent pas au brouillon. ` +
          `Destinataires réels : ${reels.join(", ")}. Objet réel : ${e?.subject ?? ""}`,
      );
    }

    // Le brouillon n'est jamais supprimé : on évite de l'envoyer deux fois.
    const messageId = e?.messageId;
    if (!messageId) throw new ErreurMail("Brouillon sans identifiant : envoi annulé, à envoyer depuis la messagerie.");
    const deja = await dansDossier(client, envoyes, () =>
      client.search({ header: { "message-id": messageId } }, { uid: true }),
    );
    if (!deja) throw new ErreurMail("Vérification du dossier Envoyés impossible : envoi annulé.");
    if (deja.length) throw new ErreurMail("Ce brouillon a déjà été envoyé.");

    const auth = identifiants();
    const smtp = connexionSmtp();
    let refuses: string[];
    try {
      const envoi = await smtp.sendMail({ envelope: { from: auth.user, to: reels }, raw: sansBcc(m.source) });
      refuses = envoi.rejected;
    } catch {
      throw new ErreurMail(
        "L'envoi a échoué ou n'a pas pu être confirmé. Ne pas réessayer sans vérifier avec l'utilisateur.",
      );
    } finally {
      smtp.close();
    }

    // Le mail est parti : un échec de copie ne doit pas passer pour un échec d'envoi.
    const copie = await client.append(envoyes, m.source, ["\\Seen"]).catch(() => false as const);
    return {
      envoye: true,
      destinataires: reels.filter((r) => !refuses.includes(r)),
      refuses,
      copie_dans_envoyes: Boolean(copie),
      note: copie
        ? "Le brouillon reste dans Brouillons : à supprimer à la main."
        : "Mail envoyé, mais sa copie dans Envoyés a échoué : NE PAS renvoyer ce brouillon.",
    };
  });
}

export interface Envoi {
  /** Identifiant stable du message : un même envoi ne part jamais deux fois. */
  messageId: string;
  a: string[];
  objet: string;
  texte: string;
  piece: { nom: string; contenu: Buffer };
}

export type Issue = { statut: "envoyee" | "a_envoyer" | "a_verifier" | "essai_ok"; detail?: string };

/**
 * Envoie un mail préparé par LG BOX. « a_envoyer » : rien n'est parti, on peut
 * recommencer ; « a_verifier » : on ne sait pas, ou seulement en partie.
 */
export async function envoyerDirect(e: Envoi, essai: boolean): Promise<Issue> {
  let tente = false;
  try {
    return await avecImap(async (client): Promise<Issue> => {
      const envoyes = await dossierSpecial(client, "\\Sent");
      if (!envoyes) throw new ErreurMail("Dossier Envoyés introuvable.");
      const deja = await dansDossier(client, envoyes, () =>
        client.search({ header: { "message-id": e.messageId } }, { uid: true }),
      );
      if (!deja) throw new ErreurMail("Vérification du dossier Envoyés impossible.");
      if (deja.length) return { statut: "envoyee", detail: "Déjà présente dans Envoyés" };

      const auth = identifiants();
      const { message } = await nodemailer
        .createTransport({ streamTransport: true, buffer: true, newline: "windows" })
        .sendMail({
          from: { name: "LG BOX", address: auth.user },
          to: e.a,
          subject: e.objet,
          text: e.texte,
          messageId: e.messageId,
          attachments: [{ filename: e.piece.nom, content: e.piece.contenu, contentType: "application/pdf" }],
        });
      const smtp = connexionSmtp();
      try {
        await smtp.verify().catch(() => {
          throw new ErreurMail("Serveur d'envoi injoignable.");
        });
        if (essai) return { statut: "essai_ok", detail: `${e.objet} — ${e.piece.nom} — ${e.piece.contenu.length} octets` };
        tente = true;
        const { rejected } = await smtp.sendMail({ envelope: { from: auth.user, to: e.a }, raw: message as Buffer });
        const copie = await client.append(envoyes, message as Buffer, ["\\Seen"]).catch(() => false as const);
        if (rejected.length) return { statut: "a_verifier", detail: `${rejected.length} destinataire(s) refusé(s)` };
        return { statut: "envoyee", detail: copie ? undefined : "Copie dans Envoyés non faite" };
      } finally {
        smtp.close();
      }
    });
  } catch (err) {
    if (tente) return { statut: "a_verifier", detail: "Envoi non confirmé par le serveur" };
    return { statut: "a_envoyer", detail: err instanceof ErreurMail ? err.message : "Erreur avant l'envoi" };
  }
}
