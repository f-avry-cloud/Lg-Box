import { readFile } from "node:fs/promises";
import { join } from "node:path";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, rgb, type PDFFont } from "pdf-lib";

export interface Facture {
  numero: string;
  /** Mois facturé, AAAA-MM. Émission le 1er, échéance le dernier jour. */
  periode: string;
  client: { nom: string; lignes: string[] };
  designation: string;
  montant: number;
  /** Plusieurs mois sur une facture : AAAA-MM, chacun au montant indiqué. */
  mois?: string[];
  /** Dates en toutes lettres, si elles diffèrent du 1er et du dernier jour du mois. */
  emission?: string;
  echeance?: string;
  fichier?: string;
  /** PDF du RIB, ajouté à la suite de la facture. */
  rib?: Buffer;
}

const MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const NOIR = rgb(0, 0, 0);
const GRIS = rgb(0x59 / 255, 0x59 / 255, 0x59 / 255);
const FOND = rgb(0xf2 / 255, 0xf2 / 255, 0xf2 / 255);
const BLEU = rgb(0x2e / 255, 0x4a / 255, 0x62 / 255);
const G = 50;
const D = 545;

export function dates(periode: string) {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(periode);
  if (!m) throw new Error("Période invalide");
  const [annee, mois] = [Number(m[1]), Number(m[2])];
  const nom = MOIS[mois - 1];
  const dernier = new Date(Date.UTC(annee, mois, 0)).getUTCDate();
  return { mois: `${nom} ${annee}`, nom, emission: `1er ${nom} ${annee}`, echeance: `${dernier} ${nom} ${annee}` };
}

/** « de janvier », « d'avril ». */
const de = (nom: string) => (/^[aeiouâéèêîôû]/.test(nom) ? `d’${nom}` : `de ${nom}`);

export const nomFichier = (f: Omit<Facture, "rib">) =>
  f.fichier ?? `Facture_${f.numero.replace("/", "-")}_${dates(f.periode).mois.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(" ", "")}.pdf`;

const police = (nom: string) => readFile(join(process.cwd(), "polices", nom));

export async function genererFacture(f: Facture): Promise<Buffer> {
  if (!(f.montant > 0)) throw new Error("Montant invalide");
  const { emission = dates(f.periode).emission, echeance = dates(f.periode).echeance } = f;
  const euros = (n: number) => `${n.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+,)/g, " ")} €`;
  const mois = f.mois ?? [f.periode];
  const montant = euros(f.montant);
  const total = euros(f.montant * mois.length);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  // Polices entières : la version réduite perd des lettres, et les ligatures en écartent.
  const normal = await doc.embedFont(await police("Carlito-Regular.ttf"), { features: { liga: false } });
  const gras = await doc.embedFont(await police("Carlito-Bold.ttf"), { features: { liga: false } });
  doc.setTitle(`Facture ${f.numero}`);
  doc.setAuthor("LG BOX");
  const page = doc.addPage([595.28, 841.89]);

  const ecrit = (t: string, x: number, y: number, taille: number, o: { p?: PDFFont; c?: typeof NOIR; droite?: number; centre?: number } = {}) => {
    const p = o.p ?? normal;
    const l = p.widthOfTextAtSize(t, taille);
    page.drawText(t, { x: o.droite !== undefined ? o.droite - l : o.centre !== undefined ? o.centre - l / 2 : x, y, size: taille, font: p, color: o.c ?? NOIR });
  };
  const coupe = (t: string, taille: number, largeur: number, p = normal) => {
    const lignes: string[] = [];
    let l = "";
    for (const mot of t.split(" ")) {
      const essai = l ? `${l} ${mot}` : mot;
      if (l && p.widthOfTextAtSize(essai, taille) > largeur) {
        lignes.push(l);
        l = mot;
      } else l = essai;
    }
    return [...lignes, l];
  };

  let y = 778;
  ecrit("LG BOX", G, y, 14, { p: gras });
  ecrit("FACTURE", 0, y - 2, 18, { p: gras, droite: D });
  [
    "Société par actions simplifiée au capital de 10 000 €",
    "31 rue de Kervignac — 29100 Douarnenez",
    "RCS Quimper 107 692 733",
    "Établissement : Centre LG BOX",
    "Non assujettie à la TVA",
  ].forEach((t, i) => ecrit(t, G, y - 18 - i * 14, 9, { c: GRIS }));
  ecrit(`N° ${f.numero}`, 0, y - 22, 11, { p: gras, droite: D });
  ecrit(`Date d’émission : ${emission}`, 0, y - 38, 9, { c: GRIS, droite: D });
  ecrit(`Date d’échéance : ${echeance}`, 0, y - 52, 9, { c: GRIS, droite: D });

  y = 680;
  page.drawLine({ start: { x: G, y }, end: { x: D, y }, thickness: 0.75, color: NOIR });

  y -= 20;
  const lignes = f.client.lignes.flatMap((l) => coupe(l, 9, 230));
  const h = 46 + lignes.length * 14;
  page.drawRectangle({ x: 298, y: y - h, width: D - 298, height: h, color: FOND });
  ecrit("FACTURÉ À", 306, y - 15, 8, { p: gras, c: GRIS });
  ecrit(f.client.nom, 306, y - 31, 11, { p: gras });
  lignes.forEach((t, i) => ecrit(t, 306, y - 47 - i * 14, 9, { c: GRIS }));

  y -= h + 24;
  const colonnes = [G, 324, 397.5, 471, D];
  page.drawRectangle({ x: G, y: y - 22, width: D - G, height: 22, color: BLEU });
  const blanc = rgb(1, 1, 1);
  ecrit("Désignation", G + 6, y - 15, 9, { p: gras, c: blanc });
  ecrit("Qté", 0, y - 15, 9, { p: gras, c: blanc, centre: (colonnes[1] + colonnes[2]) / 2 });
  ecrit("P.U. HT", 0, y - 15, 9, { p: gras, c: blanc, droite: colonnes[3] - 6 });
  ecrit("Total HT", 0, y - 15, 9, { p: gras, c: blanc, droite: D - 6 });
  const designation = coupe(f.designation, 10, 260);
  const hl = 28 + designation.length * 13;
  const haut = y;
  y -= 22;
  for (const m of mois) {
    designation.forEach((t, i) => ecrit(t, G + 6, y - 16 - i * 13, 10));
    ecrit(`Période : mois ${de(dates(m).mois)}`, G + 6, y - 18 - designation.length * 13, 9, { c: GRIS });
    const milieu = y - hl / 2 - 3;
    ecrit("1", 0, milieu, 10, { centre: (colonnes[1] + colonnes[2]) / 2 });
    ecrit(montant, 0, milieu, 10, { droite: colonnes[3] - 6 });
    ecrit(montant, 0, milieu, 10, { droite: D - 6 });
    page.drawRectangle({ x: G, y: y - hl, width: D - G, height: hl, borderColor: NOIR, borderWidth: 0.75 });
    y -= hl;
  }
  for (const x of colonnes.slice(1, 4)) {
    page.drawLine({ start: { x, y: haut }, end: { x, y }, thickness: 0.75, color: NOIR });
  }

  y -= 24;
  ecrit("Total HT", 0, y, 10, { droite: 428 });
  ecrit(total, 0, y, 10, { droite: D - 6 });
  ecrit("TVA", 0, y - 20, 10, { droite: 428 });
  ecrit("Non applicable", 0, y - 20, 10, { droite: D - 6 });
  page.drawRectangle({ x: 324, y: y - 50, width: D - 324, height: 23, color: FOND, borderColor: NOIR, borderWidth: 0.75 });
  ecrit("NET À PAYER", 0, y - 43, 11, { p: gras, droite: 428 });
  ecrit(total, 0, y - 43, 11, { p: gras, droite: D - 6 });

  y -= 88;
  ecrit("TVA non applicable — article 261 D 2° du code général des impôts (location de locaux nus).", G, y, 9, { p: gras });
  y -= 28;
  ecrit("CONDITIONS DE RÈGLEMENT", G, y, 9, { p: gras, c: GRIS });
  for (const t of [
    `Paiement à réception de facture, au plus tard le ${echeance}, par virement bancaire.`,
    "Aucun escompte n’est accordé en cas de paiement anticipé.",
    "En cas de retard de paiement, application de plein droit de pénalités de retard au taux d’intérêt appliqué par la Banque centrale européenne à son opération de refinancement la plus récente, majoré de 10 points de pourcentage, ainsi que d’une indemnité forfaitaire pour frais de recouvrement de 40 € (articles L. 441-10 et D. 441-5 du code de commerce).",
  ].flatMap((l) => coupe(l, 9, D - G))) {
    y -= 14;
    ecrit(t, G, y, 9);
  }
  y -= 28;
  ecrit("COORDONNÉES BANCAIRES", G, y, 9, { p: gras, c: GRIS });
  ecrit(`Titulaire : LG BOX — ${f.rib ? "RIB joint en page 2" : "IBAN déjà communiqué"}`, G, y - 14, 9);
  ecrit("LG BOX — société par actions simplifiée au capital de 10 000 € — 31 rue de Kervignac 29100 Douarnenez — RCS Quimper 107 692 733", 0, 44, 7, { c: GRIS, centre: (G + D) / 2 });

  if (f.rib) {
    const rib = await PDFDocument.load(f.rib);
    for (const p of await doc.copyPages(rib, rib.getPageIndices())) doc.addPage(p);
  }
  return Buffer.from(await doc.save());
}

/** Objet et texte du mail : {de_mois} devient « de janvier » ou « d'avril », {annee} l'année. */
export function message(texte: string, periode: string) {
  const { nom } = dates(periode);
  return {
    objet: `Facture ${nom[0].toUpperCase()}${nom.slice(1)} LG BOX`,
    texte: texte.replaceAll("{de_mois}", de(nom).replace("’", "'")).replaceAll("{annee}", periode.slice(0, 4)),
  };
}
