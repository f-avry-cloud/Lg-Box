"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { toast } from "sonner";

import { vibre } from "@/components/suivi/bouton-encaissement";
import {
  FeuilleEncaissement,
  type SaisieEncaissement,
} from "@/components/suivi/feuille-encaissement";
import { BlocContact } from "@/components/suivi/bloc-contact";
import { FeuilleRattachement } from "@/components/suivi/feuille-rattachement";
import { Button } from "@/components/ui/button";
import {
  basculeReglement,
  enregistreDetailReglement,
  sauvegardeObservations,
} from "@/lib/actions/suivi";
import { modifieDatesContrat, modifieLoyerContrat } from "@/lib/actions/suivi-box";
import { clotureContrat, rouvreContrat } from "@/lib/actions/suivi-contrats";
import { libelleAnciennete } from "@/lib/suivi/anciennete";
import {
  dateDuJour,
  douzeDernieresPeriodes,
  labelMoisCourt,
  labelPeriode,
} from "@/lib/suivi/period";
import { couleurPastille, initiales } from "@/lib/suivi/totals";
import {
  BOX_A_IDENTIFIER,
  MOYEN_LABELS,
  type BoxRattachable,
  type FicheLocataire,
  type LigneMois,
  type Reglement,
  type ReglementStatut,
} from "@/lib/suivi/types";
import { formatDate } from "@/lib/format";
import { loyerDuPour } from "@/lib/suivi/prorata";
import { cn } from "@/lib/utils";

const LIBELLE_STATUT: Record<ReglementStatut, string> = {
  paye: "Réglé",
  facture: "Facturé",
  partiel: "Partiellement réglé",
  retard: "En retard",
  attendu: "En attente",
};

function couleurStatut(statut: ReglementStatut): string {
  if (statut === "paye") return "var(--suivi-vert)";
  if (statut === "partiel" || statut === "retard") return "var(--suivi-orange)";
  // Facturé : réclamé mais pas encore encaissé — ni vert, ni alarmant.
  if (statut === "facture") return "var(--primary)";
  return "var(--suivi-gris)";
}

/**
 * Ce que la date saisie donnera comme premier loyer, en une phrase.
 *
 * Rien à afficher quand l'entrée tombe le 1er : le mois est plein, et
 * l'annoncer n'apprendrait rien.
 */
function apercuProrata(dateDebut: string, loyerPlein: number): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateDebut)) return null;
  const periode = dateDebut.slice(0, 7);
  const { montant, prorata } = loyerDuPour(periode, loyerPlein, dateDebut);
  if (!prorata) return null;
  return `${labelPeriode(periode)} : ${montant.toLocaleString("fr-FR")} € — ${prorata.jours} jours sur ${prorata.joursDuMois}`;
}

export function FicheLocataireVue({
  fiche,
  periode,
  boxRattachables = [],
}: {
  fiche: FicheLocataire;
  periode: string;
  boxRattachables?: BoxRattachable[];
}) {
  const router = useRouter();
  const [reglements, setReglements] = useState<Reglement[]>(fiche.reglements);
  const [observations, setObservations] = useState(fiche.locataire.observations ?? "");
  const [horodatage, setHorodatage] = useState(fiche.locataire.observations_updated_at);
  const [contratEnSaisie, setContratEnSaisie] = useState<string | null>(null);
  const [contratARattacher, setContratARattacher] = useState<string | null>(null);

  // Révision de loyer : le contrat en cours d'édition, et le montant tapé.
  // Le loyer ne se modifiait que depuis la fiche d'un box — donc jamais pour
  // les contrats qui n'en ont pas encore, et ils sont nombreux.
  const [loyerEnEdition, setLoyerEnEdition] = useState<string | null>(null);
  // Les dates du bail : jusqu'ici invisibles depuis le téléphone, alors que
  // c'est sur place qu'on apprend une entrée au 13 ou un départ annoncé.
  const [datesEnEdition, setDatesEnEdition] = useState<string | null>(null);
  const [contratAClore, setContratAClore] = useState<string | null>(null);
  const [moisCloture, setMoisCloture] = useState("");
  const [saisieDebut, setSaisieDebut] = useState("");
  const [saisieFin, setSaisieFin] = useState("");
  const [saisieLoyer, setSaisieLoyer] = useState("");

  const [enCours, demarreTransition] = useTransition();

  const parContratEtPeriode = useMemo(() => {
    const index = new Map<string, Reglement>();
    for (const r of reglements) index.set(`${r.contrat_id}|${r.periode}`, r);
    return index;
  }, [reglements]);

  const reglementDe = (contratId: string, p = periode) =>
    parContratEtPeriode.get(`${contratId}|${p}`) ?? null;

  const remplace = (contratId: string, p: string, suivant: Reglement | null) => {
    setReglements((actuels) => {
      const autres = actuels.filter((r) => !(r.contrat_id === contratId && r.periode === p));
      return suivant ? [...autres, suivant] : autres;
    });
  };

  const changeLoyer = (contratId: string) => {
    const montant = Number(saisieLoyer.replace(",", "."));
    if (!(montant > 0)) return;

    demarreTransition(async () => {
      const resultat = await modifieLoyerContrat(contratId, montant);
      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Modification impossible.");
        return;
      }
      vibre();
      toast.success(`Loyer porté à ${Math.round(montant)} €.`);
      setLoyerEnEdition(null);
      router.refresh();
    });
  };

  const clos = (contratId: string) => {
    demarreTransition(async () => {
      const resultat = await clotureContrat(contratId, moisCloture);
      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Clôture impossible.");
        return;
      }
      vibre();
      toast.success("Contrat clos.");
      setContratAClore(null);
      router.refresh();
    });
  };

  const rouvre = (contratId: string) => {
    demarreTransition(async () => {
      const resultat = await rouvreContrat(contratId);
      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Réouverture impossible.");
        return;
      }
      vibre();
      toast.success("Contrat rouvert.");
      router.refresh();
    });
  };

  const changeDates = (contratId: string) => {
    demarreTransition(async () => {
      const resultat = await modifieDatesContrat(contratId, {
        dateDebut: saisieDebut || null,
        dateFin: saisieFin || null,
      });
      if (!resultat.success) {
        vibre(60);
        toast.error(resultat.error ?? "Modification impossible.");
        return;
      }
      vibre();
      toast.success("Dates du bail mises à jour.");
      setDatesEnEdition(null);
      router.refresh();
    });
  };

  const appliqueEtEnregistre = (
    contratId: string,
    suivant: Reglement | null,
    action: () => Promise<{ success: boolean; error?: string }>
  ) => {
    const precedents = reglements;
    remplace(contratId, periode, suivant);

    demarreTransition(async () => {
      const resultat = await action();
      if (!resultat.success) {
        setReglements(precedents);
        vibre(60);
        toast.error(resultat.error ?? "Enregistrement impossible — réessayez.");
        return;
      }
      // La liste du mois affiche le même règlement : elle doit repartir du
      // serveur au retour, pas de son ancien rendu en cache.
      router.refresh();
    });
  };

  const bascule = (contratId: string) => {
    const actuel = reglementDe(contratId);
    const paye = actuel?.statut !== "paye";
    vibre();

    appliqueEtEnregistre(
      contratId,
      paye
        ? {
            id: actuel?.id ?? `optimiste-${contratId}`,
            contrat_id: contratId,
            periode,
            statut: "paye",
            montant_encaisse_eur: 0,
            date_encaissement: new Date().toISOString().slice(0, 10),
            moyen: null,
            note: null,
            date_facturation: null,
            updated_at: new Date().toISOString(),
          }
        : null,
      () => basculeReglement(contratId, periode, paye)
    );
  };

  const enregistreDetail = (ligne: LigneMois, saisie: SaisieEncaissement) => {
    setContratEnSaisie(null);
    const montant = saisie.montant;
    const statut: ReglementStatut | null =
      montant === 0 ? null : montant >= ligne.loyer_mensuel_eur ? "paye" : "partiel";

    appliqueEtEnregistre(
      ligne.contrat_id,
      statut
        ? {
            id: ligne.reglement?.id ?? `optimiste-${ligne.contrat_id}`,
            contrat_id: ligne.contrat_id,
            periode,
            statut,
            montant_encaisse_eur: montant,
            date_encaissement: saisie.date,
            moyen: (saisie.moyen as Reglement["moyen"]) ?? null,
            note: saisie.note,
            date_facturation: null,
            updated_at: new Date().toISOString(),
          }
        : null,
      () =>
        enregistreDetailReglement(ligne.contrat_id, periode, ligne.loyer_mensuel_eur, saisie)
    );
  };

  /** Sauvegarde des observations à la perte de focus, si le texte a changé. */
  const surPerteFocusObservations = () => {
    if (observations === (fiche.locataire.observations ?? "")) return;
    demarreTransition(async () => {
      const resultat = await sauvegardeObservations(fiche.locataire.id, observations);
      if (!resultat.success) {
        toast.error(resultat.error ?? "Observations non enregistrées.");
        return;
      }
      setHorodatage(new Date().toISOString());
      toast.success("Observations enregistrées.");
    });
  };

  const { locataire, contrats } = fiche;
  const plusieursBox = contrats.length > 1;

  // Statut global du mois affiché dans le badge d'en-tête : soldé seulement si
  // tous les contrats du locataire le sont.
  const statutGlobal: ReglementStatut = (() => {
    if (contrats.length === 0) return "attendu";
    const statuts = contrats.map((c) => reglementDe(c.id)?.statut ?? "attendu");
    if (statuts.every((s) => s === "paye")) return "paye";
    if (statuts.some((s) => s === "paye" || s === "partiel")) return "partiel";
    return "attendu";
  })();

  const ligneDuContrat = (contratId: string, loyer: number): LigneMois => ({
    contrat_id: contratId,
    locataire_id: locataire.id,
    nom: locataire.nom,
    societe: locataire.societe,
    box_numero: null,
    batiment: null,
    loyer_mensuel_eur: loyer,
    // La fiche montre le loyer du contrat, pas le dû d'un mois donné : il n'y
    // a donc jamais de prorata à expliquer ici.
    prorata: null,
    reglement: reglementDe(contratId),
  });

  return (
    <div className="mx-auto max-w-2xl pb-10">
      <header className="suivi-safe-top sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-background/95 px-2 py-2 backdrop-blur">
        <Link
          href={`/suivi?mois=${periode}`}
          aria-label="Retour à la liste du mois"
          className="suivi-tap flex h-11 w-11 items-center justify-center rounded-full active:bg-secondary"
        >
          <ArrowLeft className="size-6" />
        </Link>
        <span className="truncate t-corps font-medium">{labelPeriode(periode)}</span>
      </header>

      {/* En-tête locataire */}
      <section className="flex items-center gap-3 px-4 py-4">
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-full t-titre text-white"
          style={{ backgroundColor: couleurPastille(locataire.nom) }}
        >
          {initiales(locataire.nom)}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="t-titre truncate">{locataire.nom}</h1>
          {locataire.societe && (
            <p className="truncate t-meta">{locataire.societe}</p>
          )}
          <span
            className="t-etiquette mt-1 inline-block rounded-full px-2 py-1 text-white"
            style={{ backgroundColor: couleurStatut(statutGlobal) }}
          >
            {LIBELLE_STATUT[statutGlobal]}
          </span>
        </div>
      </section>

      {/* Bloc box */}
      <section className="px-4">
        <h2 className="mb-2 t-etiquette">
          {plusieursBox ? `Box (${contrats.length})` : "Box"}
        </h2>
        <div className="space-y-2">
          {contrats.map((contrat) => {
            const anciennete = libelleAnciennete(contrat.date_debut);
            return (
              <div key={contrat.id} className="suivi-carte p-3">
                <p className="t-corps font-bold text-foreground">
                  {contrat.box
                    ? `Box ${contrat.box.numero}`
                    : BOX_A_IDENTIFIER.charAt(0).toUpperCase() + BOX_A_IDENTIFIER.slice(1)}
                </p>
                {/* Un bail qui n'a pas encore pris effet ne figure dans aucun
                    mois : sans cette mention, la fiche montrait un contrat
                    d'apparence ordinaire qu'on cherchait en vain ailleurs. */}
                {contrat.date_debut && contrat.date_debut > dateDuJour() && (
                  <p
                    className="t-meta mt-0.5 font-medium"
                    style={{ color: "var(--suivi-violet)" }}
                  >
                    Bail à venir — prend effet le {formatDate(contrat.date_debut)}
                  </p>
                )}
                <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  {contrat.box?.batiment && (
                    <>
                      <dt className="text-[var(--suivi-gris)]">Bâtiment</dt>
                      <dd className="text-right font-medium">{contrat.box.batiment}</dd>
                    </>
                  )}
                  {contrat.box?.surface_m2 != null && (
                    <>
                      <dt className="text-[var(--suivi-gris)]">Surface</dt>
                      <dd className="text-right font-medium">{contrat.box.surface_m2} m²</dd>
                    </>
                  )}
                  <dt className="text-[var(--suivi-gris)]">Loyer mensuel</dt>
                  <dd className="text-right font-bold tabular-nums">
                    {contrat.loyer_mensuel_eur} €
                    <button
                      type="button"
                      onClick={() => {
                        setLoyerEnEdition(contrat.id);
                        setSaisieLoyer(String(contrat.loyer_mensuel_eur));
                      }}
                      className="suivi-tap ml-2 font-medium text-[var(--primary)] underline-offset-2 hover:underline"
                    >
                      Modifier
                    </button>
                  </dd>
                  <dt className="text-[var(--suivi-gris)]">Entrée</dt>
                  <dd className="text-right font-medium">
                    {contrat.date_debut ? formatDate(contrat.date_debut) : "inconnue"}
                    <button
                      type="button"
                      onClick={() => {
                        setDatesEnEdition(contrat.id);
                        setSaisieDebut(contrat.date_debut ?? "");
                        setSaisieFin(contrat.date_fin ?? "");
                      }}
                      className="suivi-tap ml-2 font-medium text-[var(--primary)] underline-offset-2 hover:underline"
                    >
                      Modifier
                    </button>
                  </dd>
                  {contrat.date_fin && (
                    <>
                      <dt className="text-[var(--suivi-gris)]">Sortie</dt>
                      <dd className="text-right font-medium text-[var(--suivi-orange)]">
                        {formatDate(contrat.date_fin)}
                      </dd>
                    </>
                  )}
                </dl>

                {/* Une révision de loyer vaut pour les mois à venir : ce qui
                    est déjà pointé garde le montant encaissé, qui vit sur le
                    règlement et non sur le contrat. */}
                {loyerEnEdition === contrat.id && (
                  <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3">
                    <label
                      htmlFor={`loyer-${contrat.id}`}
                      className="t-etiquette mb-1 block"
                    >
                      Nouveau loyer mensuel (€)
                    </label>
                    <input
                      id={`loyer-${contrat.id}`}
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step="1"
                      autoFocus
                      value={saisieLoyer}
                      onChange={(e) => setSaisieLoyer(e.target.value)}
                      className="mb-2 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <p className="t-meta mb-2">
                      Vaut pour les mois à venir. Les règlements déjà pointés gardent le montant
                      encaissé.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 flex-1"
                        disabled={enCours}
                        onClick={() => setLoyerEnEdition(null)}
                      >
                        Annuler
                      </Button>
                      <Button
                        type="button"
                        className="h-12 flex-1"
                        disabled={enCours || !(Number(saisieLoyer.replace(",", ".")) > 0)}
                        onClick={() => changeLoyer(contrat.id)}
                      >
                        Enregistrer
                      </Button>
                    </div>
                  </div>
                )}

                {datesEnEdition === contrat.id && (
                  <div className="mt-3 rounded-xl border border-border bg-secondary/30 p-3">
                    <label htmlFor={`debut-${contrat.id}`} className="t-etiquette mb-1 block">
                      Date d&apos;entrée
                    </label>
                    <input
                      id={`debut-${contrat.id}`}
                      type="date"
                      value={saisieDebut}
                      onChange={(e) => setSaisieDebut(e.target.value)}
                      className="mb-3 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />

                    <label htmlFor={`fin-${contrat.id}`} className="t-etiquette mb-1 block">
                      Date de sortie (vide si le bail court)
                    </label>
                    <input
                      id={`fin-${contrat.id}`}
                      type="date"
                      value={saisieFin}
                      onChange={(e) => setSaisieFin(e.target.value)}
                      className="mb-2 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />

                    {/* Le calcul se montre avant d'enregistrer : c'est le seul
                        moyen de vérifier qu'une entrée en cours de mois donne
                        bien le montant attendu. */}
                    {apercuProrata(saisieDebut, contrat.loyer_mensuel_eur) && (
                      <p
                        className="t-meta mb-2 font-medium"
                        style={{ color: "var(--suivi-bleu)" }}
                      >
                        {apercuProrata(saisieDebut, contrat.loyer_mensuel_eur)}
                      </p>
                    )}

                    <p className="t-meta mb-2">
                      L&apos;entrée en cours de mois ne se facture qu&apos;au prorata des jours
                      restants. La sortie, elle, laisse le mois entier dû.
                    </p>

                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 flex-1"
                        disabled={enCours}
                        onClick={() => setDatesEnEdition(null)}
                      >
                        Annuler
                      </Button>
                      <Button
                        type="button"
                        className="h-12 flex-1"
                        disabled={
                          enCours || (saisieFin !== "" && saisieDebut !== "" && saisieFin < saisieDebut)
                        }
                        onClick={() => changeDates(contrat.id)}
                      >
                        Enregistrer
                      </Button>
                    </div>
                  </div>
                )}

                {anciennete && (
                  <p className="mt-1 text-sm italic text-[var(--suivi-gris)]">{anciennete}</p>
                )}
                {contrat.remarque && (
                  <p className="mt-1 text-sm text-[var(--suivi-orange)]">{contrat.remarque}</p>
                )}

                {/* Le geste qui résout les « box à identifier » du carnet. */}
                {!contrat.box && boxRattachables.length > 0 && (
                  <Button
                    type="button"
                    variant="outline"
                    className="mt-3 h-12 w-full t-corps"
                    onClick={() => setContratARattacher(contrat.id)}
                  >
                    Rattacher un box
                  </Button>
                )}

                {/* Fin de vie du contrat. Clore et supprimer ne disent pas la
                    même chose : l'un enregistre un départ, l'autre efface une
                    saisie qui n'aurait pas dû exister. Un contrat qui a
                    encaissé de l'argent ne relève jamais du second. */}
                {contrat.date_fin === null ? (
                  <button
                    type="button"
                    disabled={enCours}
                    onClick={() => {
                      setContratAClore(contrat.id);
                      setMoisCloture(periode);
                    }}
                    className="suivi-tap mt-2 min-h-11 w-full rounded-lg text-sm font-medium text-[var(--suivi-gris)] active:bg-secondary"
                  >
                    Clôturer ce contrat
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={enCours}
                    onClick={() => rouvre(contrat.id)}
                    className="suivi-tap mt-2 min-h-11 w-full rounded-lg text-sm font-medium text-[var(--primary)] active:bg-secondary"
                  >
                    Rouvrir ce contrat
                  </button>
                )}

                {contratAClore === contrat.id && (
                  <div className="mt-2 rounded-xl border border-border bg-secondary/30 p-3">
                    <label htmlFor={`cloture-${contrat.id}`} className="t-etiquette mb-1 block">
                      Dernier mois dû
                    </label>
                    <input
                      id={`cloture-${contrat.id}`}
                      type="month"
                      value={moisCloture}
                      onChange={(e) => setMoisCloture(e.target.value)}
                      className="mb-2 h-14 w-full rounded-xl border border-input bg-background px-4 text-lg tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    />
                    <p className="t-meta mb-2">
                      Le contrat cesse de réclamer un loyer après ce mois. Ses règlements
                      passés sont conservés.
                    </p>
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="outline"
                        className="h-12 flex-1"
                        disabled={enCours}
                        onClick={() => setContratAClore(null)}
                      >
                        Annuler
                      </Button>
                      <Button
                        type="button"
                        className="h-12 flex-1"
                        disabled={enCours || !/^\d{4}-\d{2}$/.test(moisCloture)}
                        onClick={() => clos(contrat.id)}
                      >
                        Clôturer
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Bloc coordonnées : les boutons les plus utiles de la fiche. */}
      <section className="px-4 pt-5">
        <h2 className="mb-2 t-etiquette">
          Contacter
        </h2>
        {locataire.telephone || locataire.email ? (
          /*
            Le bloc partagé plutôt qu'une seconde série de boutons : appeler
            depuis la fiche et appeler depuis un box sont le même geste. La
            copie qui vivait ici avait déjà divergé du bloc commun.
          */
          <BlocContact telephone={locataire.telephone} email={locataire.email} />
        ) : (
          <p className="rounded-xl border border-dashed border-border p-3 t-meta">
            Aucune coordonnée renseignée.
          </p>
        )}
      </section>

      {/* Bloc règlement du mois */}
      <section className="px-4 pt-5">
        <h2 className="mb-2 t-etiquette">
          Règlement — {labelPeriode(periode)}
        </h2>
        <div className="space-y-3">
          {contrats.map((contrat) => {
            const reglement = reglementDe(contrat.id);
            const statut = reglement?.statut ?? "attendu";
            const paye = statut === "paye";
            const montant =
              reglement?.montant_encaisse_eur ||
              (paye ? contrat.loyer_mensuel_eur : 0);

            return (
              <div key={contrat.id} className="suivi-carte p-3">
                {plusieursBox && (
                  <p className="mb-1 text-sm font-medium text-[var(--suivi-gris)]">
                    {contrat.box ? `Box ${contrat.box.numero}` : BOX_A_IDENTIFIER}
                  </p>
                )}
                <p className="t-titre" style={{ color: couleurStatut(statut) }}>
                  {LIBELLE_STATUT[statut]}
                </p>

                <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-sm">
                  <dt className="text-[var(--suivi-gris)]">Montant encaissé</dt>
                  <dd className="text-right font-bold tabular-nums">
                    {montant} € / {contrat.loyer_mensuel_eur} €
                  </dd>
                  <dt className="text-[var(--suivi-gris)]">Date</dt>
                  <dd className="text-right font-medium">
                    {reglement?.date_encaissement ? formatDate(reglement.date_encaissement) : "—"}
                  </dd>
                  <dt className="text-[var(--suivi-gris)]">Moyen</dt>
                  <dd className="text-right font-medium">
                    {reglement?.moyen ? MOYEN_LABELS[reglement.moyen] : "—"}
                  </dd>
                </dl>

                {reglement?.note && (
                  <p className="mt-1 t-meta">{reglement.note}</p>
                )}

                <div className="mt-3 flex flex-col gap-2">
                  <Button
                    type="button"
                    variant={paye ? "outline" : "success"}
                    className="h-14 w-full t-corps"
                    onClick={() => bascule(contrat.id)}
                  >
                    {paye ? "Annuler le règlement" : "Marquer comme réglé"}
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-12 w-full t-corps"
                    onClick={() => setContratEnSaisie(contrat.id)}
                  >
                    Saisir montant, date et moyen
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Observations */}
      <section className="px-4 pt-5">
        <h2 className="mb-2 t-etiquette">
          Observations
        </h2>
        <textarea
          value={observations}
          onChange={(e) => setObservations(e.target.value)}
          onBlur={surPerteFocusObservations}
          rows={4}
          placeholder="Relances, promesses de paiement, changement de RIB…"
          className="w-full rounded-xl border border-input bg-card p-3 t-corps leading-relaxed outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <p className="mt-1 t-meta">
          {horodatage
            ? `Enregistré le ${formatDate(horodatage)}`
            : "Enregistrement automatique en quittant le champ."}
        </p>
      </section>

      {/* Historique 12 mois */}
      <section className="px-4 pt-5">
        <h2 className="mb-2 t-etiquette">
          Douze derniers mois
        </h2>
        <div className="grid grid-cols-6 gap-2">
          {douzeDernieresPeriodes(periode).map((p) => {
            const statuts = contrats.map(
              (c) => parContratEtPeriode.get(`${c.id}|${p}`)?.statut ?? "attendu"
            );
            const statut: ReglementStatut =
              statuts.length > 0 && statuts.every((s) => s === "paye")
                ? "paye"
                : statuts.some((s) => s === "paye" || s === "partiel")
                  ? "partiel"
                  : "attendu";

            return (
              <Link
                key={p}
                href={`/suivi/locataire/${encodeURIComponent(locataire.id)}?mois=${p}`}
                aria-label={`${labelPeriode(p)} — ${LIBELLE_STATUT[statut]}`}
                aria-current={p === periode ? "true" : undefined}
                className={cn(
                  "suivi-tap flex min-h-14 flex-col items-center justify-center rounded-xl border-2 text-xs font-semibold",
                  p === periode ? "border-foreground" : "border-transparent"
                )}
                style={{
                  backgroundColor:
                    statut === "attendu" ? "var(--secondary)" : couleurStatut(statut),
                  color: statut === "attendu" ? "var(--suivi-gris)" : "#ffffff",
                }}
              >
                <span>{labelMoisCourt(p)}</span>
                <span className="opacity-80">{p.slice(2, 4)}</span>
              </Link>
            );
          })}
        </div>
      </section>

      <FeuilleRattachement
        contratId={contratARattacher}
        dateDebutContrat={contrats.find((c) => c.id === contratARattacher)?.date_debut ?? null}
        boxDisponibles={boxRattachables}
        onFermer={() => setContratARattacher(null)}
      />

      {contratEnSaisie && (
        <FeuilleEncaissement
          ligne={ligneDuContrat(
            contratEnSaisie,
            contrats.find((c) => c.id === contratEnSaisie)?.loyer_mensuel_eur ?? 0
          )}
          periode={periode}
          onFermer={() => setContratEnSaisie(null)}
          onValider={(saisie) => {
            const contrat = contrats.find((c) => c.id === contratEnSaisie);
            if (contrat) {
              enregistreDetail(ligneDuContrat(contrat.id, contrat.loyer_mensuel_eur), saisie);
            }
          }}
        />
      )}
    </div>
  );
}
