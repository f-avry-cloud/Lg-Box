import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Le dépôt contient un autre projet Next.js à sa racine.
  turbopack: { root: __dirname },
  // Les polices des factures sont lues sur le disque.
  outputFileTracingIncludes: { "/api/factures": ["./polices/**"] },
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer"],
};

export default nextConfig;
