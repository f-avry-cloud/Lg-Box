"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { House, Landmark, LayoutGrid, Menu, UserRound } from "lucide-react";

import { cn } from "@/lib/utils";

/**
 * Cinq onglets, collés en bas : la seule zone atteignable au pouce sans
 * changer de prise. Chaque écran de l'app appartient à un onglet et un seul,
 * pour qu'on sache toujours d'où l'on vient.
 */
const ONGLETS = [
  {
    href: "/suivi/tableau-de-bord",
    libelle: "Accueil",
    icone: House,
    // Les règlements du mois (/suivi) s'ouvrent depuis la carte d'accueil.
    sous: ["/suivi/tableau-de-bord"],
    exacts: ["/suivi"],
  },
  { href: "/suivi/box", libelle: "Box", icone: LayoutGrid, sous: ["/suivi/box"], exacts: [] },
  {
    href: "/suivi/locataires",
    libelle: "Locataires",
    icone: UserRound,
    sous: ["/suivi/locataires", "/suivi/locataire/"],
    exacts: [],
  },
  { href: "/suivi/banque", libelle: "Banque", icone: Landmark, sous: ["/suivi/banque"], exacts: [] },
  {
    href: "/suivi/plus",
    libelle: "Plus",
    icone: Menu,
    sous: ["/suivi/plus", "/suivi/pilotage", "/suivi/charges", "/suivi/demandes", "/suivi/reprise"],
    exacts: [],
  },
];

export function BarreOnglets() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Navigation principale"
      className="suivi-safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card"
    >
      <div className="mx-auto grid max-w-2xl grid-cols-5">
        {ONGLETS.map(({ href, libelle, icone: Icone, sous, exacts }) => {
          const actif =
            (exacts as string[]).includes(pathname) || sous.some((s) => pathname.startsWith(s));
          return (
            <Link
              key={href}
              href={href}
              aria-current={actif ? "page" : undefined}
              className={cn(
                "suivi-tap flex min-h-15 flex-col items-center justify-center gap-0.5 text-xs",
                actif ? "font-semibold text-primary" : "font-medium text-[var(--suivi-gris)]"
              )}
            >
              <Icone className="size-6" aria-hidden />
              {libelle}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
