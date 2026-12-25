"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { LayoutGrid, Map, Pencil, Plus, Search } from "lucide-react";

import { FeuilleBox } from "@/components/suivi/feuille-box";
import { PlanInteractif, type GroupePlanVue } from "@/components/suivi/plan-interactif";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { couleurPastille } from "@/lib/suivi/totals";
import {
  estBatimentATraiter,
  type BoxListe,
  type CandidatAffectation,
  type GroupeBatiment,
} from "@/lib/suivi/types";
import {
  COULEUR_ETAT_BOX,
  LIBELLE_ETAT_BOX,
  etatBox,
} from "@/lib/suivi/disponibilite";
import { cn } from "@/lib/utils";

/**
 * Quatre états là où la liste n'en montrait que deux : sans contrat, un box
 * n'est pas pour autant vide, et un box promis n'est pas à louer. Voir
 * `lib/suivi/disponibilite.ts`.
 */
function etatDeLaLigne(box: BoxListe) {
  return etatBox({
    occupe: box.statut === "loue",
    libre: box.libre,
    reserve: box.aVenir !== null,
    perso: box.perso,
  });
}

/** Le nom à montrer sous le numéro : l'occupant, ou celui qui arrive. */
function sousTitre(box: BoxListe): string {
  if (box.locataire) return box.locataire;
  if (box.aVenir) {
    const jour = formatDate(box.aVenir.date_debut);
    return `${box.aVenir.nom} — au ${jour}`;
  }
  return LIBELLE_ETAT_BOX[etatDeLaLigne(box)];
}

/**
 * Listing des box façon carnet de contacts : en-têtes de section par bâtiment
 * qui restent collés en haut pendant le défilement, comme les lettres d'un
 * répertoire téléphonique.
 */
export function ListeBox({
  groupes,
  modifiable,
  batiments,
  candidats,
  plan,
}: {
  groupes: GroupeBatiment[];
  modifiable: boolean;
  batiments: string[];
  candidats: CandidatAffectation[];
  plan: GroupePlanVue[];
}) {
  const [recherche, setRecherche] = useState("");
  const [boxEnEdition, setBoxEnEdition] = useState<BoxListe | null>(null);
  const [creation, setCreation] = useState(false);
  const [vue, setVue] = useState<"liste" | "plan">("plan");
  const [boxChoisi, setBoxChoisi] = useState<string | null>(null);

  // Le plan renvoie un identifiant de box ; l'édition attend la ligne complète.
  const tousLesBox = useMemo(() => groupes.flatMap((g) => g.box), [groupes]);
  const choisi = tousLesBox.find((b) => b.id === boxChoisi) ?? null;
  // Locataires encore sans box : le travail de rapprochement qui reste.
  const enAttente = candidats.filter((c) => c.contrat_libre !== null).length;

  const affiches = useMemo(() => {
    const terme = recherche.trim().toLocaleLowerCase("fr");
    if (!terme) return groupes;

    return groupes
      .map((g) => ({
        ...g,
        box: g.box.filter((b) =>
          [b.numero, b.batiment ?? "", b.locataire ?? ""]
            .join(" ")
            .toLocaleLowerCase("fr")
            .includes(terme)
        ),
      }))
      .filter((g) => g.box.length > 0);
  }, [groupes, recherche]);

  const total = groupes.reduce((n, g) => n + g.box.length, 0);
  const affiche = affiches.reduce((n, g) => n + g.box.length, 0);
  const surfaceConnue = groupes.reduce((s, g) => s + g.surface_totale, 0);
  const sansSurface = groupes.reduce(
    (n, g) => n + g.box.filter((b) => b.surface_m2 == null).length,
    0
  );

  return (
    <div className="mx-auto max-w-2xl">
      <header className="suivi-safe-top sticky top-0 z-30 border-b border-border bg-background/95 px-3 pb-2 pt-2 backdrop-blur">
        <div className="flex items-baseline justify-between gap-2 px-1">
          <h1 className="t-page">Box</h1>
          <span className="text-sm tabular-nums text-[var(--suivi-gris)]">
            {recherche ? `${affiche} / ${total}` : `${total} box`}
          </span>
        </div>

        <div className="mt-2 flex gap-2">
          <div className="flex shrink-0 gap-1 rounded-full bg-secondary p-1">
            {([
              { cle: "plan" as const, libelle: "Plan", icone: Map },
              { cle: "liste" as const, libelle: "Liste", icone: LayoutGrid },
            ]).map(({ cle, libelle, icone: Icone }) => (
              <button
                key={cle}
                type="button"
                onClick={() => setVue(cle)}
                aria-pressed={vue === cle}
                className={cn(
                  "suivi-tap flex h-9 items-center gap-1 rounded-full px-3 text-sm font-semibold",
                  vue === cle ? "bg-card text-foreground shadow-sm" : "text-[var(--suivi-gris)]"
                )}
              >
                <Icone className="size-4" aria-hidden />
                {libelle}
              </button>
            ))}
          </div>
        </div>

        <div className={cn("relative mt-2", vue === "plan" && "hidden")}>
          <Search
            className="pointer-events-none absolute left-2 top-1/2 size-4 -translate-y-1/2 text-[var(--suivi-gris)]"
            aria-hidden
          />
          <input
            type="search"
            value={recherche}
            onChange={(e) => setRecherche(e.target.value)}
            placeholder="Numéro, bâtiment ou locataire"
            aria-label="Rechercher un box"
            className="h-9 w-full rounded-full border border-input bg-card pl-8 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
      </header>

      {modifiable && vue === "liste" && (
        // Bouton flottant plutôt qu'en tête d'écran : ajouter un box est un
        // geste occasionnel, mais il doit rester atteignable au pouce. Masqué
        // en vue plan, où il recouvrirait le dessin.
        <button
          type="button"
          onClick={() => setCreation(true)}
          aria-label="Ajouter un box"
          className="suivi-tap fixed bottom-[calc(var(--suivi-onglets-h)+env(safe-area-inset-bottom,0px)+1rem)] right-4 z-30 flex size-14 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-lg"
        >
          <Plus className="size-7" />
        </button>
      )}

      {!modifiable && (
        <p className="t-meta border-b border-[var(--suivi-trait)] bg-[var(--suivi-orange)]/8 px-4 py-2 text-[var(--suivi-orange)]">
          Mode démo — liste reconstituée depuis le CSV, édition indisponible.
        </p>
      )}

      {/*
        Le rapprochement locataire ↔ box était invisible : il fallait deviner
        qu'il se cachait dans la fiche d'un locataire. On annonce le travail
        restant là où il se fait, sur l'écran Box.
      */}
      {enAttente > 0 && (
        <p className="t-meta border-b border-[var(--suivi-trait)] bg-[var(--suivi-orange)]/8 px-4 py-2 text-[var(--suivi-orange)]">
          {/*
            Phrase construite en une seule expression : coupée sur plusieurs
            lignes de JSX, l'espace de début de ligne est supprimé et « s » se
            collait à « sans » (« 24 locatairessans box »).
          */}
          {`${enAttente} locataire${enAttente > 1 ? "s" : ""} sans box — ouvrez un box pour l'affecter.`}
        </p>
      )}

      {vue === "plan" ? (
        <PlanInteractif
          groupes={plan}
          boxChoisi={boxChoisi}
          onChoisirBox={setBoxChoisi}
          fiche={
            choisi && (
              <FicheSousPlan box={choisi} modifiable={modifiable} onModifier={() => setBoxEnEdition(choisi)} />
            )
          }
        />
      ) : (
      <div className="suivi-scroll-simple">
        {affiches.map((groupe) => (
          <section key={groupe.batiment}>
            <h2
              className={cn(
                "sticky z-20 flex items-baseline justify-between border-y border-border bg-secondary px-4 py-1.5 text-sm font-bold",
                "top-[calc(env(safe-area-inset-top,0px)+9.25rem)]",
                estBatimentATraiter(groupe.batiment) && "text-[var(--suivi-orange)]"
              )}
            >
              <span>{groupe.batiment}</span>
              <span className="text-xs font-medium tabular-nums text-[var(--suivi-gris)]">
                {groupe.box.length} box
                {groupe.surface_totale > 0 &&
                  ` · ${Number(groupe.surface_totale.toFixed(2))} m²`}
              </span>
            </h2>

            <ul>
              {groupe.box.map((box) => (
                <li key={box.id}>
                  <button
                    type="button"
                    disabled={!modifiable}
                    onClick={() => setBoxEnEdition(box)}
                    className="suivi-tap flex min-h-[4.5rem] w-full items-center gap-3 border-b border-border/70 bg-card px-3 py-2 text-left active:bg-secondary/60 disabled:active:bg-card"
                  >
                    <span
                      aria-hidden
                      className="flex size-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold text-white"
                      style={{ backgroundColor: couleurPastille(box.numero + groupe.batiment) }}
                    >
                      {box.numero}
                    </span>

                    <span className="min-w-0 flex-1">
                      <span className="block truncate t-corps font-bold text-foreground">
                        Box {box.numero}
                      </span>
                      <span className="block truncate t-meta">
                        {sousTitre(box)}
                      </span>
                    </span>

                    <span className="shrink-0 text-right">
                      <span
                        className={cn(
                          "block t-corps font-medium tabular-nums",
                          box.surface_m2 == null
                            ? "text-[var(--suivi-orange)]"
                            : "text-foreground"
                        )}
                      >
                        {box.surface_m2 != null
                          ? `${Number(box.surface_m2.toFixed(2))} m²`
                          : "à mesurer"}
                      </span>
                      <span
                        className="block text-sm font-medium"
                        style={{ color: COULEUR_ETAT_BOX[etatDeLaLigne(box)] }}
                      >
                        {LIBELLE_ETAT_BOX[etatDeLaLigne(box)]}
                      </span>
                    </span>

                    {modifiable && (
                      <Pencil className="size-5 shrink-0 text-[var(--suivi-gris)]" aria-hidden />
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}

        {affiches.length === 0 && (
          <p className="px-4 py-12 text-center t-corps text-[var(--suivi-gris)]">
            {recherche
              ? `Aucun box ne correspond à « ${recherche} ».`
              : "Aucun box enregistré."}
          </p>
        )}

        {affiches.length > 0 && (
          <p className="px-4 py-4 text-center t-meta">
            Surface connue : {Number(surfaceConnue.toFixed(2))} m²
            {sansSurface > 0 && ` · ${sansSurface} box sans surface renseignée`}
          </p>
        )}
      </div>
      )}

      {(boxEnEdition || creation) && (
        <FeuilleBox
          box={boxEnEdition}
          creation={creation}
          batiments={batiments}
          candidats={candidats}
          onFermer={() => {
            setBoxEnEdition(null);
            setCreation(false);
          }}
        />
      )}
    </div>
  );
}

/** Le box touché sur le plan : qui, combien, et l'action qui suit. */
function FicheSousPlan({
  box,
  modifiable,
  onModifier,
}: {
  box: BoxListe;
  modifiable: boolean;
  onModifier: () => void;
}) {
  const etat = etatDeLaLigne(box);
  const loyer = box.detail?.loyer_mensuel_eur ?? box.aVenir?.loyer_mensuel_eur ?? box.tarif_indicatif_eur;
  const reglement = box.detail?.reglement?.statut;
  const locataireId = box.detail?.locataire_id ?? box.aVenir?.locataire_id;
  const suite: Record<typeof etat, string> = {
    loue: reglement === "paye" ? "Loyer du mois payé." : reglement === "partiel" ? "Loyer du mois payé en partie." : "Loyer du mois non reçu.",
    reserve: "Réservé, aucun loyer avant l'entrée.",
    occupant_inconnu: "Occupé, mais le locataire n'est pas indiqué.",
    libre: "Disponible à la location.",
    perso: "Non compté dans les box à louer.",
  };

  return (
    <div className="suivi-carte space-y-3 p-4" aria-live="polite">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xl font-bold leading-snug">
            {box.batiment}, {/^\d/.test(box.numero) ? `box ${box.numero}` : box.numero}
          </h2>
          <p className="t-corps text-[var(--suivi-gris)]">{sousTitre(box)}</p>
        </div>
        <p className="t-nombre shrink-0 pt-0.5 text-right text-[1.0625rem] font-semibold">
          {loyer != null && `${loyer} €`}
          {box.surface_m2 != null && (
            <span className="t-aide block font-normal">{Number(box.surface_m2.toFixed(2)).toLocaleString("fr-FR")} m²</span>
          )}
        </p>
      </div>
      <p className="t-aide">{suite[etat]}</p>
      <div className="flex gap-2">
        {locataireId && (
          <Button asChild className="h-12 flex-1 text-base">
            <Link href={`/suivi/locataire/${locataireId}`}>Fiche locataire</Link>
          </Button>
        )}
        <Button variant={locataireId ? "outline" : "default"} className="h-12 flex-1 text-base" disabled={!modifiable} onClick={onModifier}>
          {etat === "occupant_inconnu" ? "Attribuer ce box" : etat === "libre" ? "Louer ce box" : "Modifier"}
        </Button>
      </div>
    </div>
  );
}
