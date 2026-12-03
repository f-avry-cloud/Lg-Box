"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { BlocLocataireBox } from "@/components/suivi/bloc-locataire-box";
import { FeuilleModale } from "@/components/suivi/feuille-modale";
import { vibre } from "@/components/suivi/bouton-encaissement";
import { Button } from "@/components/ui/button";
import { creeBox, declareBoxLibre, modifieBox, supprimeBox } from "@/lib/actions/suivi-box";
import { formatDate } from "@/lib/format";
import { BlocAffectation } from "@/components/suivi/bloc-affectation";
import { detacheBoxDuContrat } from "@/lib/actions/suivi";
import { clotureContrat } from "@/lib/actions/suivi-contrats";
import type { BoxListe, CandidatAffectation } from "@/lib/suivi/types";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Création et édition d'un box du référentiel mobile (`sr_box`).
 *
 * Ces mutations ne touchent **que** les données de l'application : corriger un
 * numéro ou une surface depuis le téléphone ne modifie rien dans /admin. Le
 * report vers le back-office, s'il a lieu un jour, sera une décision séparée
 * et explicite.
 */
export function FeuilleBox({
  box,
  creation,
  batiments,
  candidats,
  onFermer,
}: {
  /** Box à modifier, ou null en création. */
  box: BoxListe | null;
  creation: boolean;
  batiments: string[];
  candidats: CandidatAffectation[];
  onFermer: () => void;
}) {
  const router = useRouter();
  const [numero, setNumero] = useState("");
  const [surface, setSurface] = useState("");
  const [tarif, setTarif] = useState("");
  // Sortie d'un locataire : le mois choisi est le dernier dû.
  const [sortieEnCours, setSortieEnCours] = useState(false);
  const [moisSortie, setMoisSortie] = useState(() => new Date().toISOString().slice(0, 7));
  const [batiment, setBatiment] = useState("");
  const [nouveauBatiment, setNouveauBatiment] = useState(false);
  const [initialisePour, setInitialisePour] = useState<string | null>(null);
  const [confirmeSuppression, setConfirmeSuppression] = useState(false);
  // Les champs du box sont repliés par défaut sur un box occupé : le parcours
  // courant est de consulter le locataire, pas de corriger une surface.
  const [champsOuverts, setChampsOuverts] = useState(false);
  const [enCours, demarreTransition] = useTransition();

  const cle = creation ? "creation" : box?.id ?? null;

  if (cle && initialisePour !== cle) {
    setInitialisePour(cle);
    setNumero(box && !creation ? box.numero : "");
    setSurface(box && !creation && box.surface_m2 != null ? String(box.surface_m2) : "");
    setTarif(box && !creation && box.tarif_indicatif_eur != null ? String(box.tarif_indicatif_eur) : "");
    setBatiment(box?.batiment ?? batiments[0] ?? "");
    setNouveauBatiment(false);
    setConfirmeSuppression(false);
    setChampsOuverts(creation || !box?.detail);
  }

  if (!creation && !box) return null;

  const surfaceValeur = Number(surface.replace(",", "."));
  const surfaceValide = surface === "" || (Number.isFinite(surfaceValeur) && surfaceValeur > 0);
  const tarifValeur = Number(tarif.replace(",", "."));
  const tarifValide = tarif === "" || (Number.isFinite(tarifValeur) && tarifValeur > 0);
  const numeroValide = numero.trim() !== "";
  const batimentValide = batiment.trim() !== "";
  const valide = numeroValide && batimentValide && surfaceValide && tarifValide;

  const enregistre = () => {
    if (!valide) return;

    demarreTransition(async () => {
      const saisie = {
        numero: numero.trim(),
        batiment: batiment.trim(),
        // Une case vide veut dire « je ne connais pas la surface » — un état
        // légitime pour 26 des 67 box du site, pas une erreur de saisie.
        surface_m2: surface === "" ? null : surfaceValeur,
        // Vide = pas de tarif de référence. Le loyer facturé reste celui du
        // contrat : ce champ ne fait que le proposer.
        tarif_indicatif_eur: tarif === "" ? null : Math.round(tarifValeur),
      };

      const resultat = creation ? await creeBox(saisie) : await modifieBox(box!.id, saisie);

      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Enregistrement impossible.");
        return;
      }

      vibre();
      toast.success(creation ? `Box ${saisie.numero} créé.` : `Box ${saisie.numero} enregistré.`);
      onFermer();
      router.refresh();
    });
  };

  const supprime = () => {
    if (!box) return;
    demarreTransition(async () => {
      const resultat = await supprimeBox(box.id);
      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Suppression impossible.");
        return;
      }
      vibre();
      toast.success(`Box ${box.numero} supprimé.`);
      onFermer();
      router.refresh();
    });
  };

  return (
    <FeuilleModale
      ouverte
      titre={creation ? "Nouveau box" : `Box ${box!.numero}`}
      onFermer={onFermer}
    >
      {!creation && box?.detail && <BlocLocataireBox box={box} />}

      {/* Champs du box, repliables : présents mais pas au premier plan. */}
      {!creation && box?.detail && (
        <button
          type="button"
          onClick={() => setChampsOuverts((o) => !o)}
          aria-expanded={champsOuverts}
          className="suivi-tap mb-3 flex min-h-12 w-full items-center justify-between rounded-xl border border-border px-3 text-sm font-semibold active:bg-secondary"
        >
          Modifier le box
          <ChevronDown
            className={cn("size-5 transition-transform", champsOuverts && "rotate-180")}
            aria-hidden
          />
        </button>
      )}

      <div className={cn(!champsOuverts && "hidden")}>
      <label className="mb-1 block text-sm font-medium" htmlFor="box-numero">
        Numéro
      </label>
      <input
        id="box-numero"
        type="text"
        value={numero}
        onChange={(e) => setNumero(e.target.value)}
        placeholder="2A, 10bis…"
        className="mb-1 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!numeroValide && numero !== "" && (
        <p className="mb-2 text-sm font-medium text-destructive">Le numéro ne peut pas être vide.</p>
      )}

      <label className="mb-1 mt-3 block text-sm font-medium" htmlFor="box-surface">
        Surface (m²)
      </label>
      <input
        id="box-surface"
        type="number"
        inputMode="decimal"
        min={0}
        step="0.01"
        value={surface}
        onChange={(e) => setSurface(e.target.value)}
        placeholder="Laisser vide si inconnue"
        className="mb-1 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!surfaceValide && (
        <p className="mb-2 text-sm font-medium text-destructive">
          La surface doit être un nombre positif.
        </p>
      )}

      <label className="mb-1 mt-3 block text-sm font-medium" htmlFor="box-tarif">
        Tarif indicatif (€ / mois)
      </label>
      <input
        id="box-tarif"
        type="number"
        inputMode="numeric"
        min={0}
        step="1"
        value={tarif}
        onChange={(e) => setTarif(e.target.value)}
        placeholder="Facultatif"
        className="mb-1 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      {!tarifValide ? (
        <p className="mb-2 text-sm font-medium text-destructive">
          Le tarif doit être un nombre positif.
        </p>
      ) : (
        <p className="mb-2 t-meta">
          Sert à proposer un loyer à l&apos;affectation. Le loyer facturé reste celui du contrat
          {box?.detail ? ` — aujourd'hui ${box.detail.loyer_mensuel_eur} €.` : "."}
        </p>
      )}

      <span className="mb-1 mt-3 block text-sm font-medium">Bâtiment</span>
      {nouveauBatiment ? (
        <input
          type="text"
          value={batiment}
          onChange={(e) => setBatiment(e.target.value)}
          placeholder="Nom du bâtiment"
          aria-label="Nouveau bâtiment"
          className="mb-4 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <div className="mb-4 grid grid-cols-3 gap-2">
          {batiments.map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => setBatiment(b)}
              className={cn(
                "suivi-tap min-h-14 rounded-xl border px-1 text-sm font-medium",
                batiment === b
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background active:bg-secondary"
              )}
            >
              {b}
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              setNouveauBatiment(true);
              setBatiment("");
            }}
            className="suivi-tap min-h-14 rounded-xl border border-dashed border-border bg-background px-1 text-sm font-medium active:bg-secondary"
          >
            Autre…
          </button>
        </div>
      )}

      </div>

      {/*
        Disponibilité. C'est ici, et nulle part ailleurs, qu'un box devient
        louable : l'absence de contrat ne prouve rien, puisque 24 box du site
        sont occupés par des locataires pas encore rapprochés.

        Le bloc s'affiche aussi sur un box loué, car un locataire peut rendre
        les lieux avant l'échéance de son bail tout en ayant réglé le mois
        entamé. Le box est alors à relouer le jour même, et personne d'autre
        que l'exploitant ne peut le dire.
      */}
      {!creation && box && (
        <div className="mb-4 rounded-xl border border-border bg-secondary/30 p-3">
          <span className="t-etiquette mb-2 block">Disponibilité</span>
          <div className="flex gap-2">
            {(
              box.locataire
                ? ([
                    [false, "Occupé"],
                    [true, "Vidé — à relouer"],
                  ] as const)
                : ([
                    [false, "Locataire à identifier"],
                    [true, "Libre — à louer"],
                  ] as const)
            ).map(([valeur, libelle]) => (
              <button
                key={String(valeur)}
                type="button"
                disabled={enCours}
                aria-pressed={box.libre === valeur}
                onClick={() => {
                  demarreTransition(async () => {
                    const resultat = await declareBoxLibre(box.id, valeur);
                    if (!resultat.success) {
                      vibre(60);
                      toast.error(resultat.error ?? "Modification impossible.");
                      return;
                    }
                    vibre();
                    toast.success(
                      valeur ? "Box à relouer." : "Box marqué occupé."
                    );
                    router.refresh();
                  });
                }}
                className={cn(
                  "suivi-tap min-h-12 flex-1 rounded-xl border text-xs font-semibold",
                  box.libre === valeur
                    ? "border-transparent text-white"
                    : "border-border bg-background active:bg-secondary"
                )}
                // Les mêmes couleurs que le plan : rouge ce qui est à louer,
                // vert ce qui est loué à quelqu'un de connu, bleu ce qui reste
                // à rapprocher. Un sélecteur qui contredirait le dessin
                // obligerait à retenir deux codes au lieu d'un.
                style={
                  box.libre === valeur
                    ? {
                        backgroundColor: valeur
                          ? "var(--suivi-rouge)"
                          : box.locataire
                            ? "var(--suivi-vert)"
                            : "var(--suivi-bleu)",
                      }
                    : undefined
                }
              >
                {libelle}
              </button>
            ))}
          </div>
          <p className="t-meta mt-2">
            Sans contrat rattaché, un box est présumé occupé : il n&apos;apparaît à louer que
            si vous l&apos;affirmez ici.
          </p>
        </div>
      )}

      {/*
        Affectation dans le sens box → locataire : c'est ainsi que l'exploitant
        raisonne quand il identifie un box sur le terrain. Le sens inverse
        existe aussi, depuis la fiche du locataire.

        Le bloc gère les deux cas — locataire en attente de box, ou déjà logé
        et qui en prend un second. Voir `bloc-affectation.tsx`.
      */}
      {/* L'arrivant, avant tout le reste. Son bail désigne déjà cette case :
          ne rien afficher ici faisait dire à l'écran que le box est libre,
          pendant que la fiche du locataire montrait le rattachement. Un même
          fait, deux réponses contraires selon le côté d'où on le regardait. */}
      {!creation && box?.aVenir && !box.detail && (
        <div
          className="mb-4 rounded-xl border p-3"
          style={{
            borderColor: "var(--suivi-violet)",
            backgroundColor: "color-mix(in srgb, var(--suivi-violet) 8%, transparent)",
          }}
        >
          <span className="t-etiquette block" style={{ color: "var(--suivi-violet)" }}>
            Réservé
          </span>
          <p className="t-corps mt-1 font-bold">{box.aVenir.nom}</p>
          <p className="t-meta mt-0.5">
            Bail du {formatDate(box.aVenir.date_debut)} ·{" "}
            <span className="t-nombre">
              {box.aVenir.loyer_mensuel_eur.toLocaleString("fr-FR")} €
            </span>
          </p>
          <Link
            href={`/suivi/locataire/${encodeURIComponent(box.aVenir.locataire_id)}`}
            className="suivi-tap mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-[var(--primary)]"
          >
            Ouvrir la fiche
          </Link>
        </div>
      )}

      {/* Un box promis n'est pas à attribuer : proposer le rattachement le
          louerait une seconde fois. */}
      {!creation && box && !box.detail && !box.aVenir && (
        <BlocAffectation box={box} candidats={candidats} onFermer={onFermer} />
      )}

      {/*
        Deux intentions, deux boutons — et c'est tout le sujet.

        « Détacher » ne disait pas laquelle on servait. Quand un locataire
        rendait l'un de ses deux box, c'était le seul geste offert : le box
        partait, le contrat restait, et son loyer continuait d'être réclamé à
        quelqu'un qui n'occupait plus rien. L'erreur d'affectation et le départ
        n'ont pourtant rien en commun.
      */}
      {!creation && box?.locataire && (
        <div className="mb-4 rounded-xl border border-border bg-secondary/40 p-3">
          <p className="t-corps truncate font-bold">{box.locataire}</p>
          <p className="t-meta mt-0.5">
            {box.detail?.loyer_mensuel_eur != null
              ? `${box.detail.loyer_mensuel_eur.toLocaleString("fr-FR")} € par mois`
              : "Locataire rattaché à ce box"}
          </p>

          <div className="mt-3 flex flex-col gap-2">
            <Button
              type="button"
              variant="outline"
              className="h-12 w-full t-corps"
              disabled={enCours}
              onClick={() => setSortieEnCours(true)}
            >
              Le locataire quitte ce box
            </Button>

            <button
              type="button"
              disabled={enCours}
              onClick={() => {
                demarreTransition(async () => {
                  const resultat = await detacheBoxDuContrat(box.contrat_id!);
                  if (!resultat.success) {
                    vibre(60);
                    toast.error(resultat.error ?? "Détachement impossible.");
                    return;
                  }
                  vibre();
                  toast.success("Box détaché. Le contrat cherche sa case.");
                  onFermer();
                  router.refresh();
                });
              }}
              className="suivi-tap min-h-11 w-full rounded-lg px-3 text-sm font-medium text-[var(--suivi-gris)] active:bg-secondary"
            >
              Erreur d&apos;affectation — détacher sans clore
            </button>
          </div>

          {/* La sortie se pose à la fin d'un mois : tout mois commencé est dû,
              et clore au 15 laisserait croire le contraire. */}
          {sortieEnCours && (
            <div className="mt-3 rounded-xl border border-border bg-background p-3">
              <label htmlFor="mois-sortie" className="t-etiquette mb-1 block">
                Dernier mois dû
              </label>
              <input
                id="mois-sortie"
                type="month"
                value={moisSortie}
                onChange={(e) => setMoisSortie(e.target.value)}
                className="mb-2 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="t-meta mb-2">
                Le contrat s&apos;arrête à la fin de ce mois et cesse de réclamer un loyer.
                Ses règlements passés sont conservés.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  className="h-12 flex-1"
                  disabled={enCours}
                  onClick={() => setSortieEnCours(false)}
                >
                  Annuler
                </Button>
                <Button
                  type="button"
                  className="h-12 flex-1"
                  disabled={enCours || !/^\d{4}-\d{2}$/.test(moisSortie)}
                  onClick={() => {
                    demarreTransition(async () => {
                      const resultat = await clotureContrat(box.contrat_id!, moisSortie);
                      if (!resultat.success) {
                        vibre(60);
                        toast.error(resultat.error ?? "Clôture impossible.");
                        return;
                      }
                      vibre();
                      toast.success("Contrat clos. Le box se libère au mois suivant.");
                      setSortieEnCours(false);
                      onFermer();
                      router.refresh();
                    });
                  }}
                >
                  Clôturer
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <Button type="button" variant="outline" className="h-14 flex-1 t-corps" onClick={onFermer}>
          Annuler
        </Button>
        <Button
          type="button"
          className="h-14 flex-1 t-corps"
          disabled={enCours || !valide}
          onClick={enregistre}
        >
          {enCours ? "Enregistrement…" : creation ? "Créer" : "Enregistrer"}
        </Button>
      </div>

      {!creation && (
        <div className="mt-3 border-t border-border pt-3">
          {confirmeSuppression ? (
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                className="h-12 flex-1"
                onClick={() => setConfirmeSuppression(false)}
              >
                Non, garder
              </Button>
              <Button
                type="button"
                variant="destructive"
                className="h-12 flex-1"
                disabled={enCours}
                onClick={supprime}
              >
                Supprimer
              </Button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmeSuppression(true)}
              className="suivi-tap min-h-11 w-full text-sm font-medium text-destructive"
            >
              Supprimer ce box
            </button>
          )}
        </div>
      )}

      <p className="mt-3 text-center t-meta">
        Ces données appartiennent à l&apos;application. Le back-office n&apos;est pas modifié.
      </p>
    </FeuilleModale>
  );
}
