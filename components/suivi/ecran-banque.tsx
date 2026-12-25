"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Camera, ChevronRight, Paperclip } from "lucide-react";
import { toast } from "sonner";

import { FeuilleModale } from "@/components/suivi/feuille-modale";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions/result";
import {
  classeDepense,
  ecarteVirement,
  lienJustificatif,
  lieJustificatif,
  valideVirement,
} from "@/lib/actions/suivi-banque";
import { formatDate } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import {
  CATEGORIES_DEPENSE,
  justificatifManquant,
  moisProposables,
  nomDepense,
  refusJustificatif,
  separeOperations,
  type ContratPayable,
  type Depense,
  type EtatBanque,
  type OperationBanque,
} from "@/lib/suivi/banque";
import { labelPeriode } from "@/lib/suivi/period";
import { cn } from "@/lib/utils";

const euros = (n: number) =>
  `${n.toLocaleString("fr-FR", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })} €`;
const CHAMP =
  "h-12 w-full rounded-xl border border-input bg-card px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring";

export function EcranBanque({
  etat,
  operations,
  depenses,
  contrats,
  periode,
  modifiable,
}: {
  etat: EtatBanque | null;
  operations: OperationBanque[];
  depenses: Depense[];
  contrats: ContratPayable[];
  periode: string;
  modifiable: boolean;
}) {
  const manquants = depenses.filter(justificatifManquant);
  const { aTraiter, anciennes } = separeOperations(operations, periode);
  const [vue, setVue] = useState<"recus" | "depenses">("recus");
  const [manquantsSeuls, setManquantsSeuls] = useState(false);
  const [operation, setOperation] = useState<OperationBanque | null>(null);
  const [depenseId, setDepenseId] = useState<string | null>(null);
  // La dépense se relit dans la liste : après un envoi, la feuille se met à jour.
  const depense = depenses.find((d) => d.id === depenseId) ?? null;

  const affichees = manquantsSeuls ? manquants : depenses;
  const parMois = new Map<string, Depense[]>();
  for (const d of affichees) {
    const mois = d.date_operation.slice(0, 7);
    parMois.set(mois, [...(parMois.get(mois) ?? []), d]);
  }

  return (
    <div className="suivi-safe-top mx-auto max-w-2xl">
      <div className="suivi-scroll-simple space-y-4 px-4 pt-5">
        <header>
          <h1 className="t-page">Banque</h1>
          <p className="t-aide" style={etat?.statut === "active" ? undefined : { color: "var(--suivi-orange)" }}>
            {etat?.statut === "active"
              ? `Compte LG BOX, lecture seule${etat.valide_jusqu ? `, valable jusqu'au ${formatDate(etat.valide_jusqu.slice(0, 10))}` : ""}`
              : "La liaison est à renouveler : les opérations ne sont plus lues."}
          </p>
        </header>

        <div className="grid grid-cols-2 gap-1 rounded-xl bg-secondary p-1">
          {([
            ["recus", "Reçus", aTraiter.length],
            ["depenses", "Dépenses", manquants.length],
          ] as const).map(([cle, libelle, n]) => (
            <button
              key={cle}
              type="button"
              aria-pressed={vue === cle}
              onClick={() => setVue(cle)}
              className={cn(
                "suivi-tap h-11 rounded-[0.625rem] text-[0.9375rem] font-semibold",
                vue === cle ? "bg-card text-foreground" : "text-[var(--suivi-gris)]"
              )}
            >
              {libelle}
              {n > 0 && <span className="t-nombre ml-1.5 font-medium text-[var(--suivi-orange)]">{n}</span>}
            </button>
          ))}
        </div>

        {vue === "recus" ? (
          <>
            <section className="space-y-2">
              <h2 className="t-titre">À vérifier</h2>
              {aTraiter.length === 0 ? (
                <p className="suivi-carte t-corps p-4">Tous les virements récents sont traités.</p>
              ) : (
                <ListeOperations operations={aTraiter} onChoisir={setOperation} />
              )}
            </section>
            {anciennes.length > 0 && (
              <details className="group">
                <summary className="suivi-tap t-corps flex min-h-11 cursor-pointer items-center font-semibold text-primary">
                  {`${anciennes.length} virement${anciennes.length > 1 ? "s" : ""} des mois passés`}
                </summary>
                <p className="t-aide mb-2">
                  Reçus avant la liaison bancaire, la plupart pour des loyers déjà pointés à la main.
                </p>
                <ListeOperations operations={anciennes} onChoisir={setOperation} />
              </details>
            )}
          </>
        ) : (
          <>
            {manquants.length > 0 && (
              <button
                type="button"
                aria-pressed={manquantsSeuls}
                onClick={() => setManquantsSeuls((v) => !v)}
                className={cn(
                  "suivi-tap min-h-11 rounded-xl px-4 text-sm font-semibold",
                  manquantsSeuls ? "bg-primary text-primary-foreground" : "bg-card text-foreground"
                )}
              >
                {`${manquants.length} sans justificatif`}
              </button>
            )}
            {affichees.length === 0 && (
              <p className="suivi-carte t-corps p-4">
                {manquantsSeuls ? "Tous les justificatifs sont là." : "Aucune dépense lue pour l'instant."}
              </p>
            )}
            {[...parMois].map(([mois, lignes]) => (
              <section key={mois} className="space-y-2">
                <h2 className="flex items-baseline justify-between">
                  <span className="t-titre">{labelPeriode(mois)}</span>
                  <span className="t-aide t-nombre">{euros(lignes.reduce((t, d) => t + d.montant, 0))}</span>
                </h2>
                <ul className="suivi-carte divide-y divide-[var(--suivi-trait)] overflow-hidden">
                  {lignes.map((d) => (
                    <li key={d.id}>
                      <button
                        type="button"
                        onClick={() => setDepenseId(d.id)}
                        className="suivi-tap flex min-h-15 w-full items-center gap-3 px-4 py-2 text-left active:bg-secondary"
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[0.9375rem] font-semibold">{nomDepense(d.libelle)}</span>
                          <span className="t-aide flex items-center gap-1.5">
                            {d.justificatif_url && <Paperclip className="size-3.5 shrink-0" aria-label="Justificatif joint" />}
                            <span className="truncate">
                              {d.date_operation.slice(8, 10)}, {d.categorie ?? "à classer"}
                              {justificatifManquant(d) && (
                                <span className="text-[var(--suivi-orange)]">, sans justificatif</span>
                              )}
                            </span>
                          </span>
                        </span>
                        <span className="t-nombre shrink-0 text-[0.9375rem] font-semibold">{euros(d.montant)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </>
        )}
      </div>

      {operation && (
        <FeuilleOperation
          key={operation.id}
          operation={operation}
          contrats={contrats}
          modifiable={modifiable}
          onFermer={() => setOperation(null)}
        />
      )}
      {depense && (
        <FeuilleDepense key={depense.id} depense={depense} modifiable={modifiable} onFermer={() => setDepenseId(null)} />
      )}
    </div>
  );
}

function ListeOperations({
  operations,
  onChoisir,
}: {
  operations: OperationBanque[];
  onChoisir: (o: OperationBanque) => void;
}) {
  return (
    <ul className="suivi-carte divide-y divide-[var(--suivi-trait)] overflow-hidden">
      {operations.map((o) => (
        <li key={o.id}>
          <button
            type="button"
            onClick={() => onChoisir(o)}
            className="suivi-tap flex min-h-15 w-full items-center gap-3 px-4 py-2 text-left active:bg-secondary"
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[0.9375rem] font-semibold">{o.payeur ?? "Payeur inconnu"}</span>
              <span className="t-aide block truncate">
                {formatDate(o.date_operation)}, {(o.motif ?? "à vérifier").toLocaleLowerCase("fr")}
              </span>
            </span>
            <span className="t-nombre shrink-0 text-[0.9375rem] font-semibold">{euros(o.montant)}</span>
            <ChevronRight className="size-4 shrink-0 text-[var(--suivi-gris)]" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Lance une action, affiche son vrai message d'erreur, rafraîchit l'écran. */
function useAction() {
  const router = useRouter();
  const [enCours, demarre] = useTransition();
  const lance = (action: () => Promise<ActionResult>, succes: string, ensuite?: () => void) =>
    demarre(async () => {
      try {
        const r = await action();
        if (!r.success) {
          toast.error(r.error ?? "L'enregistrement a échoué.");
          return;
        }
        toast.success(succes);
        ensuite?.();
        router.refresh();
      } catch {
        toast.error("Connexion interrompue. Rien n'est confirmé, réessayez.");
      }
    });
  return { enCours, lance };
}

function FeuilleOperation({
  operation: o,
  contrats,
  modifiable,
  onFermer,
}: {
  operation: OperationBanque;
  contrats: ContratPayable[];
  modifiable: boolean;
  onFermer: () => void;
}) {
  const { enCours, lance } = useAction();
  const [ids, setIds] = useState<string[]>(o.contrat_ids);
  const [periode, setPeriode] = useState(o.periode);
  const choisis = contrats.filter((c) => ids.includes(c.id));
  const total = choisis.reduce((t, c) => t + c.loyer, 0);
  const mois = [...new Set([...moisProposables(o.date_operation), o.periode])].sort();

  return (
    <FeuilleModale ouverte titre={`${euros(o.montant)} reçus`} onFermer={onFermer}>
      <p className="t-corps -mt-2">{o.payeur ?? "Payeur inconnu"}</p>
      {o.libelle && <p className="t-aide mt-1 break-words">{o.libelle}</p>}

      <label htmlFor="op-locataire" className="mb-1 mt-4 block text-sm font-semibold">Locataire</label>
      <select
        id="op-locataire"
        className={CHAMP}
        value={ids.length > 1 ? "plusieurs" : (ids[0] ?? "")}
        onChange={(e) => setIds(e.target.value ? [e.target.value] : [])}
      >
        <option value="">Choisir</option>
        {ids.length > 1 && (
          <option value="plusieurs" disabled>{choisis.map((c) => c.nom).join(" et ")}</option>
        )}
        {contrats.map((c) => (
          <option key={c.id} value={c.id}>{`${c.nom}, ${euros(c.loyer)}`}</option>
        ))}
      </select>
      {choisis.length > 0 && total !== o.montant && (
        <p className="t-aide mt-1 text-[var(--suivi-orange)]">
          Loyer attendu : {euros(total)}.{" "}
          {o.montant < total ? "Le mois sera noté en paiement partiel." : "Le surplus restera à attribuer."}
        </p>
      )}

      <label htmlFor="op-mois" className="mb-1 mt-4 block text-sm font-semibold">Mois réglé</label>
      <select id="op-mois" className={CHAMP} value={periode} onChange={(e) => setPeriode(e.target.value)}>
        {mois.map((m) => (
          <option key={m} value={m}>{labelPeriode(m)}</option>
        ))}
      </select>

      <div className="mt-5 space-y-2">
        <Button
          className="h-12 w-full text-base"
          disabled={!modifiable || enCours || ids.length === 0}
          onClick={() => lance(() => valideVirement(o.id, ids, periode), "Loyer pointé.", onFermer)}
        >
          Pointer ce loyer
        </Button>
        <Button
          variant="outline"
          className="h-12 w-full text-base"
          disabled={!modifiable || enCours}
          onClick={() => lance(() => ecarteVirement(o.id), "Virement mis de côté.", onFermer)}
        >
          Ce n&apos;est pas un loyer à pointer
        </Button>
        {!modifiable && <p className="t-aide text-center">Indisponible en mode démo.</p>}
      </div>
    </FeuilleModale>
  );
}

/**
 * Réduit une photo avant l'envoi : un ticket reste lisible à 1 800 px, et la
 * conversion en JPEG règle le format propre à l'iPhone.
 */
async function prepare(fichier: File): Promise<File> {
  if (fichier.type === "application/pdf") return fichier;
  const image = await createImageBitmap(fichier);
  const echelle = Math.min(1, 1800 / Math.max(image.width, image.height));
  const toile = document.createElement("canvas");
  toile.width = Math.round(image.width * echelle);
  toile.height = Math.round(image.height * echelle);
  toile.getContext("2d")!.drawImage(image, 0, 0, toile.width, toile.height);
  image.close();
  const blob = await new Promise<Blob | null>((r) => toile.toBlob(r, "image/jpeg", 0.8));
  if (!blob) throw new Error("image");
  return new File([blob], "justificatif.jpg", { type: "image/jpeg" });
}

function FeuilleDepense({
  depense: d,
  modifiable,
  onFermer,
}: {
  depense: Depense;
  modifiable: boolean;
  onFermer: () => void;
}) {
  const { enCours, lance } = useAction();
  const [categorie, setCategorie] = useState(d.categorie ?? "");
  const [sans, setSans] = useState(d.statut === "ignore");
  const photo = useRef<HTMLInputElement>(null);
  const fichier = useRef<HTMLInputElement>(null);

  const joint = (f: File | undefined) => {
    if (!f) return;
    lance(async () => {
      let pret: File;
      try {
        pret = await prepare(f);
      } catch {
        return { success: false, error: "Cette image ne s'ouvre pas. Essayez une photo ou un PDF." };
      }
      const refus = refusJustificatif(pret);
      if (refus) return { success: false, error: refus };
      const chemin = `depenses/${d.id}/${Date.now()}.${pret.type === "application/pdf" ? "pdf" : "jpg"}`;
      const espace = createClient().storage.from("documents");
      const { error } = await espace.upload(chemin, pret, { contentType: pret.type });
      if (error) return { success: false, error: error.message };
      const r = await lieJustificatif(d.id, chemin);
      if (!r.success) await espace.remove([chemin]);
      return r;
    }, "Justificatif enregistré.");
  };

  const ouvre = async () => {
    // L'onglet s'ouvre pendant le geste : Safari bloque ceux qui viennent après.
    const onglet = window.open("", "_blank");
    const { url, error } = await lienJustificatif(d.id).catch(() => ({ url: undefined, error: "Connexion interrompue." }));
    if (url && onglet) onglet.location.href = url;
    else {
      onglet?.close();
      toast.error(error ?? "Le justificatif ne s'ouvre pas.");
    }
  };

  return (
    <FeuilleModale ouverte titre={nomDepense(d.libelle)} onFermer={onFermer}>
      <p className="t-corps -mt-2">
        <span className="t-nombre font-semibold">{euros(d.montant)}</span>, le {formatDate(d.date_operation)}
      </p>
      {d.libelle && <p className="t-aide mt-1 break-words">{d.libelle}</p>}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <Button variant="outline" className="h-12 text-base" disabled={!modifiable || enCours} onClick={() => photo.current?.click()}>
          <Camera className="size-5" aria-hidden />
          Photographier
        </Button>
        <Button variant="outline" className="h-12 text-base" disabled={!modifiable || enCours} onClick={() => fichier.current?.click()}>
          <Paperclip className="size-5" aria-hidden />
          Fichier
        </Button>
      </div>
      <input ref={photo} type="file" accept="image/*" capture="environment" hidden aria-label="Photographier le justificatif"
        onChange={(e) => { joint(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={fichier} type="file" accept="image/*,application/pdf" hidden aria-label="Choisir un justificatif"
        onChange={(e) => { joint(e.target.files?.[0]); e.target.value = ""; }} />
      {d.justificatif_url && (
        <button type="button" onClick={ouvre} disabled={!modifiable} className="suivi-tap mt-1 min-h-11 text-[0.9375rem] font-semibold text-primary">
          Voir le justificatif joint
        </button>
      )}

      <label htmlFor="dep-categorie" className="mb-1 mt-4 block text-sm font-semibold">Catégorie</label>
      <select id="dep-categorie" className={CHAMP} value={categorie} onChange={(e) => setCategorie(e.target.value)}>
        <option value="">Choisir</option>
        {CATEGORIES_DEPENSE.map((c) => <option key={c}>{c}</option>)}
      </select>
      {!d.justificatif_url && (
        <label className="t-corps mt-3 flex min-h-11 items-center gap-3">
          <input type="checkbox" checked={sans} onChange={(e) => setSans(e.target.checked)} className="size-5 accent-[var(--primary)]" />
          Il n&apos;y aura pas de justificatif
        </label>
      )}

      <Button
        className="mt-4 h-12 w-full text-base"
        disabled={!modifiable || enCours || !categorie}
        onClick={() => lance(() => classeDepense(d.id, { categorie, sansJustificatif: sans }), "Dépense classée.", onFermer)}
      >
        {enCours ? "Enregistrement" : "Enregistrer"}
      </Button>
      {!modifiable && <p className="t-aide mt-2 text-center">Indisponible en mode démo.</p>}
    </FeuilleModale>
  );
}
