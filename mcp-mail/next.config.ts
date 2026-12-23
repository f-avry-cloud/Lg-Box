import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Le dépôt contient un autre projet Next.js à sa racine.
  turbopack: { root: __dirname },
  serverExternalPackages: ["imapflow", "mailparser", "nodemailer"],
};

export default nextConfig;
