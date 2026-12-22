import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';

// YouTube : adresses et appels à l'Edge Function « youtube » (la clé Google reste sur le serveur).

/** Identifiant de la vidéo dans une adresse YouTube, ou null si ce n'en est pas une. */
export function youtubeId(input: string): string | null {
  const text = input.trim();
  if (/^[\w-]{11}$/.test(text)) return text;
  let u: URL;
  try { u = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
  const parts = u.pathname.split('/').filter(Boolean);
  const id = host === 'youtu.be' ? parts[0]
    : host === 'youtube.com' || host === 'youtube-nocookie.com'
      ? (parts[0] === 'watch' ? u.searchParams.get('v') : ['embed', 'shorts', 'live', 'v'].includes(parts[0]) ? parts[1] : null)
      : null;
  return id && /^[\w-]{11}$/.test(id) ? id : null;
}

export interface YouTubeVideo { id: string; title: string; channel: string; description?: string; duration_s?: number | null; thumb: string }
export interface YouTubeSearch { q: string; language?: string; pageToken?: string }

const MESSAGES: Record<string, string> = {
  not_configured: 'La recherche YouTube n’est pas encore activée sur ce site. Cherchez la vidéo sur YouTube puis collez son lien.',
  quota: 'Le nombre de recherches YouTube gratuites est atteint pour aujourd’hui. Collez le lien d’une vidéo, ou revenez demain.',
  unavailable: 'Cette vidéo est supprimée, privée, ou son auteur interdit de la lire sur d’autres sites.',
  forbidden: 'La recherche YouTube est réservée aux intervenants et à l’administration.',
  login_required: 'Votre session a expiré : reconnectez-vous.',
};
export class YouTubeError extends Error { constructor(public code: string) { super(MESSAGES[code] ?? 'YouTube ne répond pas pour le moment. Vous pouvez coller le lien de la vidéo.'); } }

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('youtube', { body });
  if (error) throw new YouTubeError(error instanceof FunctionsHttpError ? (await error.context.json().catch(() => ({})))?.code ?? '' : '');
  return data as T;
}
/** Titre, chaîne et disponibilité d'une vidéo. Ne demande aucune clé. */
export const checkYouTube = (id: string) => call<YouTubeVideo>({ action: 'check', id });
export const searchYouTube = (s: YouTubeSearch) => call<{ videos: YouTubeVideo[]; next: string | null }>({ action: 'search', ...s });
/** Contrôle les vidéos YouTube de la plateforme et note celles qui ont disparu. */
export const verifyYouTube = (from: number) => call<{ checked: number; missing: number; next: number | null }>({ action: 'verify', from });

export const youtubeSearchPage = (q: string) => `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
