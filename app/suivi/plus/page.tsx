import Link from "next/link";
import { ChevronRight, CircleCheck, Gauge, Inbox, Monitor, PhoneCall, Wallet } from "lucide-react";

const LIENS = [
  { href: "/suivi", titre: "Règlements du mois", detail: "Pointer un loyer, revenir sur un mois passé", icone: CircleCheck },
  { href: "/suivi/pilotage", titre: "Pilotage", detail: "Marge, trésorerie, box à relouer, factures", icone: Gauge },
  { href: "/suivi/charges", titre: "Charges", detail: "Crédit, assurance, abonnements", icone: Wallet },
  { href: "/suivi/demandes", titre: "Demandes", detail: "Personnes qui cherchent un box", icone: Inbox },
  { href: "/suivi/reprise", titre: "Reprise du centre", detail: "Locataires à prévenir du changement", icone: PhoneCall },
  { href: "/admin", titre: "Ancien module", detail: "Contrats et documents, sur ordinateur", icone: Monitor },
];

export default function PlusPage() {
  return (
    <div className="suivi-safe-top mx-auto max-w-2xl">
      <div className="suivi-scroll-simple space-y-5 px-4 pt-5">
        <h1 className="t-page">Plus</h1>
        <ul className="suivi-carte divide-y divide-[var(--suivi-trait)] overflow-hidden">
          {LIENS.map(({ href, titre, detail, icone: Icone }) => (
            <li key={href}>
              <Link href={href} className="suivi-tap flex min-h-16 items-center gap-3 px-4 py-2 active:bg-secondary">
                <Icone className="size-5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-[0.9375rem] font-semibold">{titre}</span>
                  <span className="t-aide block">{detail}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-[var(--suivi-gris)]" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
