import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isConfigured = Boolean(url && anonKey);

/** Une session est peut-être enregistrée, ou portée par le lien d'un e-mail. À lire avant que supabase-js ne nettoie l'adresse. */
export const mayHaveSession = (() => {
  try {
    return /[#&?](access_token|code|token_hash|error)=/.test(location.href) || Object.keys(localStorage).some((k) => /^sb-.+-auth-token/.test(k));
  } catch { return true; }
})();

// Seule la clé publique "anon" est utilisée côté navigateur : la sécurité repose sur la RLS.
export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'missing-key', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

/** Lève une erreur lisible si la requête Supabase a échoué, sinon renvoie les données. */
export function must<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(translateError(res.error.message));
  return res.data as T;
}

const PAGE = 1000;
/**
 * Lit toutes les lignes d'une requête : Supabase n'en renvoie que 1 000 à la fois, sans prévenir.
 * La requête doit être triée jusqu'à une colonne unique, sinon une ligne peut être sautée ou répétée d'une page à l'autre.
 */
export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (;;) {
    const part = must(await page(rows.length, rows.length + PAGE - 1)) as T[];
    rows.push(...part);
    if (part.length < PAGE) return rows;
  }
}

export function translateError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'E-mail ou mot de passe incorrect.';
  if (m.includes('email not confirmed')) return 'Veuillez confirmer votre adresse e-mail (lien reçu par e-mail).';
  if (m.includes('user already registered')) return 'Un compte existe déjà avec cette adresse e-mail.';
  if (m.includes('password should be at least')) return 'Le mot de passe doit contenir au moins 8 caractères.';
  if (m.includes('row-level security') || m.includes('accès refusé') || m.includes('permission denied'))
    return 'Action non autorisée pour votre compte.';
  if (m.includes('jwt expired')) return 'Votre session a expiré. Reconnectez-vous pour continuer.';
  if (m.includes('duplicate key')) return 'Cet élément existe déjà.';
  if (m.includes('failed to fetch')) return 'Connexion impossible. Vérifiez votre accès Internet.';
  if (m.includes('rate limit')) return 'Trop de tentatives en peu de temps. Patientez quelques minutes puis réessayez.';
  if (m.includes('for security purposes')) return 'Pour des raisons de sécurité, patientez une minute avant de réessayer.';
  if (m.includes('unable to validate email') || m.includes('invalid format')) return 'Adresse e-mail invalide.';
  if (m.includes('weak password') || m.includes('password is known')) return 'Mot de passe trop faible : choisissez-en un plus long ou plus original.';
  if (m.includes('should contain at least one character')) return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  if (m.includes('should be different from the old')) return 'Le nouveau mot de passe doit être différent de l’ancien.';
  return message;
}
