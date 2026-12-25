import Link from "next/link";
import { ChevronRight, Search } from "lucide-react";

import { formatDate } from "@/lib/format";
import { MOIS_DE_RESERVE, separeOperations, tresorerie } from "@/lib/suivi/banque";
import { chargesDuMois } from "@/lib/suivi/charges";
import { compteDisponibilite } from "@/lib/suivi/disponibilite";
import { labelPeriode, periodeCourante, shiftPeriode } from "@/lib/suivi/period";
import {
  candidatsAffectation,
  estModeDemo,
  etatBanque,
  listeBox,
  listeCharges,
  loyersDuMois,
  operationsATraiter,
  planParBatiment,
  statsTableauDeBord,
} from "@/lib/suivi/repository";

export const dynamic = "force-dynamic";

const euros = (n: number) => `${n.toLocaleString("fr-FR", { maximumFractionDigits: 0 })} €`;
const s = (n: number) => (n > 1 ? "s" : "");
/** Repères de la jauge : au-delà de quinze box, la marge est confortable. */
const REPERES = 15;

type Action = { nb: number; titre: string; detail: string; href: string; urgent?: boolean };

/**
 * L'accueil répond à trois questions, dans l'ordre : les loyers sont-ils
 * rentrés, que reste-t-il à faire, de quelle marge dispose-t-on. Le détail des
 * chiffres vit dans Pilotage.
 */
export default async function AccueilPage() {
  const periode = periodeCourante();
  const [loyers, stats, plan, groupes, candidats, operations, banque, charges] = await Promise.all([
    loyersDuMois(),
    statsTableauDeBord(periode),
    planParBatiment(),
    listeBox(),
    candidatsAffectation(),
    operationsATraiter(),
    etatBanque(),
    listeCharges(),
  ]);

  const { aTraiter } = separeOperations(operations, periode);
  const totalVirements = aTraiter.reduce((t, o) => t + o.montant, 0);
  const aIdentifier = compteDisponibilite(plan.flatMap((g) => g.boxes)).occupantInconnu;
  const sansBox = candidats.filter((c) => c.contrat_libre !== null).length;
  const suivant = shiftPeriode(periode, 1);
  const entrees = groupes
    .flatMap((g) => g.box)
    .filter((b) => b.aVenir && b.aVenir.date_debut.slice(0, 7) <= suivant)
    .sort((a, b) => a.aVenir!.date_debut.localeCompare(b.aVenir!.date_debut));
  const entree = entrees[0];
  const renouveler = banque !== null && banque.statut !== "active";

  const actions: Action[] = [
    { nb: renouveler ? 1 : 0, titre: "Liaison bancaire à renouveler", detail: "Les virements ne sont plus lus", href: "/suivi/banque", urgent: true },
    { nb: loyers.nbRetards, titre: `Locataire${s(loyers.nbRetards)} en retard`, detail: `${euros(loyers.totalRetard)} à recevoir`, href: "/suivi", urgent: true },
    { nb: aTraiter.length, titre: `Virement${s(aTraiter.length)} à vérifier`, detail: `${euros(totalVirements)} reçus`, href: "/suivi/banque" },
    { nb: stats.demandesNouvelles, titre: `Nouvelle${s(stats.demandesNouvelles)} demande${s(stats.demandesNouvelles)}`, detail: "Personnes à rappeler", href: "/suivi/demandes" },
    {
      nb: aIdentifier, titre: "Box à attribuer", href: "/suivi/box",
      detail: sansBox > 0 ? `${sansBox} locataire${s(sansBox)} sans box indiqué` : "Occupant à identifier",
    },
    {
      nb: entrees.length, titre: `Entrée${s(entrees.length)} à venir`, href: "/suivi/box",
      detail: entree ? `${entree.batiment}, box ${entree.numero}, le ${formatDate(entree.aVenir!.date_debut)}` : "",
    },
  ].filter((a) => a.nb > 0);

  const echeance = chargesDuMois(charges, periode)
    .filter((c) => /^cr[ée]dit/i.test(c.libelle))
    .reduce((t, c) => t + c.montant_eur, 0);
  const reserve = tresorerie(banque, echeance, stats.chargesRetenues);
  const reserveFaible = reserve !== null && reserve.mois < MOIS_DE_RESERVE;

  const part = loyers.attendu > 0 ? Math.min(100, (loyers.percu / loyers.attendu) * 100) : 0;
  const lue = banque?.derniere_synchro
    ? new Date(banque.derniere_synchro).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "long", hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div className="suivi-safe-top mx-auto max-w-2xl">
      <div className="suivi-scroll-simple space-y-5 px-4 pt-5">
        <header className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="t-page">{labelPeriode(periode)}</h1>
            <p className="t-aide">{lue ? `Banque lue ${lue}` : "Banque non reliée"}</p>
          </div>
          <Link
            href="/suivi/locataires"
            aria-label="Rechercher un locataire"
            className="suivi-tap flex size-11 shrink-0 items-center justify-center rounded-xl bg-card active:bg-secondary"
          >
            <Search className="size-5" aria-hidden />
          </Link>
        </header>

        {estModeDemo() && <p className="t-aide">Mode démo : données fictives.</p>}

        <Link href="/suivi" className="suivi-tap block rounded-[1.25rem] bg-primary p-5 text-primary-foreground">
          <span className="flex items-end justify-between gap-3">
            <span>
              <span className="block text-sm text-[#d5ecee]">Loyers payés</span>
              <span className="t-nombre block text-[2.75rem] font-bold leading-[3rem] tracking-[-0.03em]">
                {loyers.payes} / {loyers.dus}
              </span>
            </span>
            <span className="t-nombre text-right">
              <span className="block text-xl font-semibold">{euros(loyers.percu)}</span>
              <span className="block text-sm text-[#d5ecee]">sur {euros(loyers.attendu)}</span>
            </span>
          </span>
          <span
            role="img"
            aria-label={`${Math.round(part)} % des loyers reçus`}
            className="mt-3.5 block h-2 overflow-hidden rounded-full bg-[#3e8991]"
          >
            <span className="block h-full bg-white" style={{ width: `${part}%` }} />
          </span>
        </Link>

        <section className="space-y-2">
          <h2 className="t-titre">À traiter</h2>
          {actions.length === 0 ? (
            <p className="suivi-carte t-corps p-4">Rien en attente.</p>
          ) : (
            <ul className="suivi-carte divide-y divide-[var(--suivi-trait)] overflow-hidden">
              {actions.map((a) => (
                <li key={a.titre}>
                  <Link href={a.href} className="suivi-tap flex min-h-15 items-center gap-3 px-4 py-2 active:bg-secondary">
                    <span
                      className="t-nombre flex h-8 min-w-8 items-center justify-center rounded-[0.625rem] px-1.5 text-[0.9375rem] font-bold"
                      style={
                        a.urgent
                          ? { background: "var(--suivi-orange)", color: "#fff" }
                          : { background: "var(--accent)", color: "var(--accent-foreground)" }
                      }
                    >
                      {a.nb}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[0.9375rem] font-semibold">{a.titre}</span>
                      <span className="t-aide block truncate">{a.detail}</span>
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-[var(--suivi-gris)]" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2">
          <h2 className="t-titre">Marge avant le point mort</h2>
          <Link href="/suivi/pilotage" className="suivi-tap suivi-carte block space-y-2.5 p-4 active:bg-secondary">
            {stats.boxAvantDeficit === null ? (
              <span className="t-corps block">Saisissez vos charges pour la calculer.</span>
            ) : (
              <>
                <span className="block text-xl font-bold tracking-[-0.01em]">
                  {stats.boxAvantDeficit === 0
                    ? "Aucun box ne peut se vider"
                    : `${stats.boxAvantDeficit} box peu${stats.boxAvantDeficit > 1 ? "vent" : "t"} se vider`}
                </span>
                <span className="flex gap-1" aria-hidden>
                  {Array.from({ length: REPERES }, (_, i) => (
                    <span
                      key={i}
                      className="h-3.5 flex-1 rounded"
                      style={{ background: i < stats.boxAvantDeficit! ? "var(--primary)" : "#c3dbdd" }}
                    />
                  ))}
                </span>
                <span className="t-aide block">
                  Au loyer moyen de {euros(stats.loyerMoyen)}, avec{" "}
                  {(stats.tauxImpaye * 100).toLocaleString("fr-FR", { maximumFractionDigits: 1 })}{"\u00a0"}% d&apos;impayés
                  constatés et {euros(stats.chargesRetenues)} de charges.
                </span>
              </>
            )}
          </Link>
        </section>

        {reserve && (
          <section className="space-y-2">
            <h2 className="t-titre">Trésorerie</h2>
            <Link href="/suivi/banque" className="suivi-tap suivi-carte block space-y-1 p-4 active:bg-secondary">
              <span
                className="t-nombre block text-xl font-bold tracking-[-0.01em]"
                style={reserveFaible ? { color: "var(--suivi-orange)" } : undefined}
              >
                {euros(reserve.apresPret)}
              </span>
              <span className="t-aide block">
                En fin de mois, échéance du prêt déduite. Soit{" "}
                {Math.max(0, reserve.mois).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} mois de charges
                {reserveFaible ? ", en dessous des deux mois conseillés." : "."}
              </span>
            </Link>
          </section>
        )}
      </div>
    </div>
  );
}
