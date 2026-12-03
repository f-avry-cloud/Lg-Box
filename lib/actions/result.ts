// Type de retour commun pour les Server Actions appelées directement depuis
// un composant client (hors formulaires useActionState). Next.js redacte le
// message des erreurs *jetées* (throw) par une Server Action en production
// ("An error occurred in the Server Components render..." + digest) — on
// renvoie donc toujours un résultat structuré pour que l'utilisateur voie le
// vrai message d'erreur.
export type ActionResult = { success: boolean; error?: string };

export const ok: ActionResult = { success: true };

export function fail(error: string): ActionResult {
  return { success: false, error };
}

/**
 * Une écriture refusée par RLS **ne renvoie pas d'erreur** : elle ne touche
 * simplement aucune ligne. Un `update` ou un `delete` qui ne regarde que
 * `error` annonce donc un succès alors que rien n'a bougé — et l'écran
 * affiche « enregistré » devant une donnée inchangée.
 *
 * C'est ce qui a rendu un box impossible à déclarer libre : le bouton
 * répondait, le message de succès s'affichait, la base ne changeait pas.
 *
 * Le remède est de demander les lignes touchées avec `.select(...)` puis de
 * les compter. Cette fonction fait le compte ; elle rend `null` quand tout
 * s'est bien passé, pour s'écrire `const echec = …; if (echec) return echec;`.
 */
export function echecEcriture(
  resultat: { data: unknown[] | null; error: { message: string } | null },
  absent: string
): ActionResult | null {
  if (resultat.error) return fail(resultat.error.message);
  if (!resultat.data || resultat.data.length === 0) return fail(absent);
  return null;
}
