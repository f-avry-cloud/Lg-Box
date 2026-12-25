import { deposer } from "./depot.ts";

Deno.serve((req) =>
  deposer(req, {
    urlBase: Deno.env.get("SUPABASE_URL")!,
    cleService: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  }).catch((e) => {
    console.error((e as Error).message);
    return new Response(JSON.stringify({ erreur: "Erreur inattendue" }), { status: 500 });
  })
);
