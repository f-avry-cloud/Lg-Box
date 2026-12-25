import type { MetadataRoute } from "next";

/**
 * Manifeste de l'app compagnon. Servi ici plutôt que par app/manifest.ts pour
 * que `start_url` pointe sur /suivi : l'icône posée sur l'écran d'accueil doit
 * ouvrir le carnet d'encaissement, pas la page vitrine du site.
 */
const manifest: MetadataRoute.Manifest = {
  name: "LG BOX — Mobile",
  short_name: "LG BOX",
  description: "Gestion LG BOX au format téléphone : tableau de bord, box, règlements.",
  start_url: "/suivi/tableau-de-bord",
  scope: "/suivi",
  display: "standalone",
  orientation: "portrait",
  background_color: "#f2f6f6",
  theme_color: "#0b6570",
  lang: "fr",
  dir: "ltr",
  icons: [
    { src: "/suivi/icone-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
    { src: "/suivi/icone-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
    { src: "/suivi/icone-512-maskable.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
  ],
};

export function GET() {
  return Response.json(manifest, {
    headers: { "content-type": "application/manifest+json" },
  });
}
