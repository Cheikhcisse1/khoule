import { must, supabase } from './supabase';
import { fileLabel } from './storage';
import type { PersonName, SchoolClass } from './types';
import { CYCLES, CYCLE_ORDER } from './format';

// Cours vidéo : types, lecture des données et envoi des fichiers.
// Les droits (qui voit, qui publie, qui valide) sont vérifiés par la base, jamais ici.

export type VideoStatus = 'draft' | 'pending' | 'approved' | 'published' | 'rejected' | 'archived';
export type ResourceKind = 'document' | 'exercise' | 'correction';

export interface VideoProgress { position_s: number; duration_s: number; watched_s: number; completed: boolean; updated_at: string }
export interface Video {
  id: string; title: string; description: string | null; source: 'upload' | 'youtube'; youtube_id: string | null; channel: string | null;
  file_path: string | null; thumb_path: string | null; subtitles_path: string | null; duration_s: number | null;
  class_id: number; subject_id: number; chapter: string | null; notions: string[]; category_id: number | null; language: string;
  visibility: 'all' | 'courses'; status: VideoStatus; review_note: string | null; published_at: string | null; unavailable_at: string | null;
  author_id: string | null; updated_at: string;
  subject: { name: string; color: string } | null; class: { code: string; name: string } | null; author: PersonName | null;
  progress: VideoProgress[];
  /** Adresse de la miniature, calculée au chargement (temporaire pour les fichiers privés). */
  thumb?: string | null;
}
export interface VideoResource { id: string; video_id: string; kind: ResourceKind; title: string; body: string | null; file_path: string | null; size_bytes: number | null }
export interface VideoPath {
  id: string; title: string; description: string | null; class_id: number; subject_id: number; published: boolean; author_id: string | null;
  subject: { name: string; color: string } | null; class: { code: string } | null; items: { video_id: string; position: number }[];
}

export const VIDEO_STATUS: Record<VideoStatus, { label: string; tone: 'neutral' | 'success' | 'warning' | 'danger' | 'info' }> = {
  draft: { label: 'Brouillon', tone: 'neutral' }, pending: { label: 'En attente', tone: 'warning' }, approved: { label: 'Approuvée', tone: 'info' },
  published: { label: 'Publiée', tone: 'success' }, rejected: { label: 'Refusée', tone: 'danger' }, archived: { label: 'Archivée', tone: 'neutral' },
};
export const LANGUAGES: Record<string, string> = { fr: 'Français', en: 'Anglais', wo: 'Wolof', ar: 'Arabe', autre: 'Autre' };
export const RESOURCE_KIND: Record<ResourceKind, string> = { document: 'Document', exercise: 'Exercice', correction: 'Correction' };

const COLS = 'id,title,description,source,youtube_id,channel,file_path,thumb_path,subtitles_path,duration_s,class_id,subject_id,chapter,notions,'
  + 'category_id,language,visibility,status,review_note,published_at,unavailable_at,author_id,updated_at,'
  + 'subject:subjects(name,color),class:classes(code,name),author:profiles!videos_author_id_fkey(first_name,last_name),'
  + 'progress:video_progress(position_s,duration_s,watched_s,completed,updated_at)';
const PATH_COLS = '*, subject:subjects(name,color), class:classes(code), items:video_path_items(video_id,position)';
export const PAGE = 24;

/** Même règle que search_norm() dans la base : minuscules, sans accents. */
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/œ/g, 'oe').replace(/æ/g, 'ae').replace(/’/g, "'");

export function duration(s: number | null | undefined): string {
  if (!s) return '';
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(Math.floor(s % 60)).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
export const seenPct = (v: Video) => {
  const p = v.progress[0];
  return !p ? 0 : p.completed ? 100 : p.duration_s ? Math.min(99, Math.round((p.position_s / p.duration_s) * 100)) : 0;
};

/** Ajoute les miniatures : image de YouTube, ou adresses temporaires demandées en une seule fois pour les fichiers privés. */
async function withThumbs(rows: Video[]): Promise<Video[]> {
  const paths = rows.map((v) => v.thumb_path).filter((p): p is string => !!p);
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data } = await supabase.storage.from('videos').createSignedUrls(paths, 3600);
    for (const d of data ?? []) if (d.path && d.signedUrl) urls.set(d.path, d.signedUrl);
  }
  return rows.map((v) => ({ ...v, thumb: (v.thumb_path && urls.get(v.thumb_path)) || (v.youtube_id ? `https://i.ytimg.com/vi/${v.youtube_id}/mqdefault.jpg` : null) }));
}

export interface VideoFilter {
  source?: 'upload' | 'youtube'; /** « cycle:college » ou identifiant de classe */ level?: string; subjectId?: string; chapter?: string; categoryId?: string;
  q?: string; authorId?: string; status?: VideoStatus; ids?: string[]; from?: number; limit?: number; excludeId?: string;
}

/** Recherche dans les vidéos visibles. Sans statut demandé : les vidéos publiées. */
export async function fetchVideos(f: VideoFilter, classes: SchoolClass[] = []): Promise<Video[]> {
  if (f.ids && !f.ids.length) return [];
  let q = supabase.from('videos').select(COLS);
  if (f.ids) q = q.in('id', f.ids);
  else if (f.authorId) { q = q.eq('author_id', f.authorId); if (f.status) q = q.eq('status', f.status); }
  else q = q.eq('status', f.status ?? 'published');
  if (f.source) q = q.eq('source', f.source);
  if (f.level?.startsWith('cycle:')) q = q.in('class_id', classes.filter((c) => c.cycle === f.level!.slice(6)).map((c) => c.id));
  else if (f.level) q = q.eq('class_id', Number(f.level));
  if (f.subjectId) q = q.eq('subject_id', Number(f.subjectId));
  if (f.chapter) q = q.eq('chapter', f.chapter);
  if (f.categoryId) q = q.eq('category_id', Number(f.categoryId));
  if (f.excludeId) q = q.neq('id', f.excludeId);
  for (const w of norm(f.q ?? '').replace(/[%_\\,()"]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 8)) q = q.ilike('search', `%${w}%`);
  const from = f.from ?? 0;
  const rows = must(await q.order(f.authorId || (f.status && f.status !== 'published') ? 'updated_at' : 'published_at', { ascending: f.status === 'pending' })
    .order('id').range(from, from + (f.limit ?? PAGE) - 1)) as unknown as Video[];
  return withThumbs(rows);
}

export async function fetchVideo(id: string): Promise<(Video & { transcript: string | null }) | null> {
  const row = must(await supabase.from('videos').select(`${COLS},transcript`).eq('id', id).maybeSingle()) as unknown as (Video & { transcript: string | null }) | null;
  return row && { ...row, ...(await withThumbs([row]))[0], transcript: row.transcript };
}

/** Vidéos dans l'ordre demandé (parcours, recommandations). */
export async function fetchOrdered(ids: string[]): Promise<Video[]> {
  const map = new Map((await fetchVideos({ ids, limit: Math.max(ids.length, 1) })).map((v) => [v.id, v]));
  return ids.map((i) => map.get(i)).filter((v): v is Video => !!v);
}

/** Vidéos commencées et pas terminées, la plus récente d'abord. */
export async function fetchResume(limit = 4): Promise<Video[]> {
  const rows = must(await supabase.from('video_progress').select('video_id').eq('completed', false).gt('position_s', 5)
    .order('updated_at', { ascending: false }).limit(limit)) as { video_id: string }[];
  return (await fetchOrdered(rows.map((r) => r.video_id))).filter((v) => v.status === 'published');
}
export async function fetchRecommended(limit = 8): Promise<{ video: Video; reason: string }[]> {
  const rows = must(await supabase.rpc('recommended_videos', { p_limit: limit })) as { video_id: string; reason: string }[];
  const why = new Map(rows.map((r) => [r.video_id, r.reason]));
  return (await fetchOrdered(rows.map((r) => r.video_id))).map((video) => ({ video, reason: why.get(video.id)! }));
}

export async function fetchPaths(): Promise<VideoPath[]> {
  return must(await supabase.from('video_paths').select(PATH_COLS).order('created_at', { ascending: false }).limit(200)) as unknown as VideoPath[];
}
export async function fetchPath(id: string): Promise<{ path: VideoPath; videos: Video[] } | null> {
  const path = must(await supabase.from('video_paths').select(PATH_COLS).eq('id', id).maybeSingle()) as unknown as VideoPath | null;
  return path && { path, videos: await fetchOrdered([...path.items].sort((a, b) => a.position - b.position).map((i) => i.video_id)) };
}

let categories: Promise<{ id: number; name: string; sort_order: number }[]> | null = null;
export function loadCategories(force = false) {
  if (!categories || force) {
    categories = (async () => must(await supabase.from('video_categories').select('*').order('sort_order').order('name')) as { id: number; name: string; sort_order: number }[])();
    categories.catch(() => { categories = null; });
  }
  return categories;
}

/** Classes regroupées par cycle, pour les listes de choix. */
export const byCycle = (classes: SchoolClass[]) =>
  CYCLE_ORDER.map((c) => ({ cycle: c, label: CYCLES[c], classes: classes.filter((x) => x.cycle === c) })).filter((g) => g.classes.length);

// ---------------------------------------------------------------------------
// Fichiers
// ---------------------------------------------------------------------------
/** Taille maximale, réglable sans toucher au code. Le bucket « videos » a sa propre limite (50 Mo), à relever aussi si besoin. */
export const MAX_VIDEO_MB = Number(import.meta.env.VITE_VIDEO_MAX_MB) || 50;
export const VIDEO_TYPES = ['video/mp4', 'video/webm'];

export function checkVideoFile(f: File): string | null {
  if (!VIDEO_TYPES.includes(f.type)) return 'Format non accepté : choisissez une vidéo MP4 ou WebM.';
  if (f.size > MAX_VIDEO_MB * 1024 * 1024) {
    return `Cette vidéo pèse ${Math.round(f.size / 1024 / 1024)} Mo (maximum ${MAX_VIDEO_MB} Mo). Réduisez-la, ou mettez-la sur YouTube en « non répertoriée » et collez son lien.`;
  }
  return null;
}

const MIME: Record<string, string> = { mp4: 'video/mp4', webm: 'video/webm', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', vtt: 'text/vtt', pdf: 'application/pdf' };

/** Envoi avec progression réelle (l'envoi de supabase-js n'en donne pas) et annulation. Un envoi coupé par le réseau est repris trois fois. */
export async function uploadVideoFile(videoId: string, file: File, opts: { onProgress?: (pct: number) => void; signal?: AbortSignal } = {}): Promise<string> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const base = file.name.slice(0, -(ext.length + 1)).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 60) || 'fichier';
  if (!MIME[ext]) throw new Error(`Type de fichier non accepté : ${file.name}.`);
  const path = `${videoId}/${Date.now()}_${base}.${ext}`;
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) throw new Error('Votre session a expiré : reconnectez-vous.');
  for (let attempt = 1; ; attempt++) {
    try {
      await send(path, new File([file], file.name, { type: MIME[ext] }), session.access_token, opts);
      return path;
    } catch (e) {
      if (!(e instanceof NetworkCut) || attempt >= 3) throw e;
      await new Promise((ok) => setTimeout(ok, attempt * 2000));
    }
  }
}
class NetworkCut extends Error {}

function send(path: string, file: File, token: string, { onProgress, signal }: { onProgress?: (pct: number) => void; signal?: AbortSignal }): Promise<void> {
  return new Promise((ok, ko) => {
    if (signal?.aborted) return ko(new Error('Envoi annulé.'));
    const x = new XMLHttpRequest();
    x.open('POST', `${import.meta.env.VITE_SUPABASE_URL}/storage/v1/object/videos/${path}`);
    x.setRequestHeader('authorization', `Bearer ${token}`);
    x.setRequestHeader('apikey', import.meta.env.VITE_SUPABASE_ANON_KEY);
    x.setRequestHeader('x-upsert', 'false');
    x.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(Math.round((e.loaded / e.total) * 100)); };
    x.onerror = () => ko(new NetworkCut('Connexion coupée pendant l’envoi. Vérifiez Internet puis réessayez.'));
    x.onabort = () => ko(new Error('Envoi annulé.'));
    x.onload = () => {
      if (x.status < 300) return ok();
      const m = `${x.status} ${x.responseText}`;
      ko(new Error(/413|exceeded|too large/i.test(m) ? 'Le serveur refuse ce fichier : il est trop volumineux.'
        : /mime|415/i.test(m) ? 'Le serveur refuse ce type de fichier.'
        : /row-level|security|403|401/i.test(m) ? 'Envoi non autorisé pour votre compte.' : 'L’envoi a échoué. Réessayez.'));
    };
    signal?.addEventListener('abort', () => x.abort(), { once: true });
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    x.send(body);
  });
}

export const signedVideoUrl = async (path: string, seconds = 7200) => {
  const { data, error } = await supabase.storage.from('videos').createSignedUrl(path, seconds);
  if (error || !data) throw new Error('Cette vidéo ne peut pas être ouverte pour le moment.');
  return data.signedUrl;
};
export const videoFileLabel = fileLabel;

/** Durée de la vidéo et image tirée des premières secondes (miniature proposée automatiquement). */
export function inspectVideo(file: File): Promise<{ duration: number; thumb: File | null }> {
  return new Promise((ok, ko) => {
    const el = document.createElement('video');
    const url = URL.createObjectURL(file);
    let timer = 0;
    const done = (thumb: File | null) => { clearTimeout(timer); const d = el.duration; URL.revokeObjectURL(url); ok({ duration: Number.isFinite(d) ? Math.round(d) : 0, thumb }); };
    el.muted = true; el.playsInline = true; el.preload = 'auto';
    el.onerror = () => { clearTimeout(timer); URL.revokeObjectURL(url); ko(new Error('Cette vidéo ne peut pas être lue par le navigateur. Convertissez-la en MP4 (H.264).')); };
    el.onloadeddata = () => {
      timer = window.setTimeout(() => done(null), 5000);   // image impossible à extraire : la vidéo reste valable
      // Les enregistrements faits dans un navigateur n'annoncent pas leur durée : aller à la fin l'oblige à la calculer
      if (Number.isFinite(el.duration)) shoot(); else el.currentTime = 1e8;
    };
    let shooting = false;
    const shoot = () => { shooting = true; el.currentTime = Math.min(3, el.duration / 4) || 0.1; };
    el.onseeked = () => {
      if (!shooting) return Number.isFinite(el.duration) ? shoot() : done(null);
      const w = Math.min(640, el.videoWidth);
      if (!w) return done(null);
      const c = document.createElement('canvas');
      c.width = w; c.height = Math.round((w * el.videoHeight) / el.videoWidth);
      c.getContext('2d')!.drawImage(el, 0, 0, c.width, c.height);
      c.toBlob((b) => done(b && new File([b], 'miniature.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.8);
    };
    el.src = url;
  });
}

/** Sous-titres .srt convertis en .vtt, le seul format lu par les navigateurs. */
export async function toVtt(file: File): Promise<{ file: File; text: string }> {
  let vtt = (await file.text()).replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!vtt.startsWith('WEBVTT')) vtt = `WEBVTT\n\n${vtt.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')}`;
  if (!/\d{2}:\d{2}[.:]\d{2,3}.*-->/.test(vtt)) throw new Error('Ce fichier de sous-titres est vide ou illisible (formats .vtt et .srt).');
  return { file: new File([vtt], 'sous-titres.vtt', { type: 'text/vtt' }), text: vttText(vtt) };
}
/** Texte seul des sous-titres : sert de transcription, lue par l'assistant et par la recherche. */
export function vttText(vtt: string): string {
  const lines: string[] = [];
  for (const block of vtt.split(/\n{2,}/)) {
    const rows = block.split('\n');
    const at = rows.findIndex((r) => r.includes('-->'));
    if (at < 0) continue;
    for (const r of rows.slice(at + 1)) {
      const t = r.replace(/<[^>]*>/g, '').trim();
      if (t && t !== lines[lines.length - 1]) lines.push(t);
    }
  }
  return lines.join(' ').replace(/([.!?…]) (?=\p{Lu})/gu, '$1\n').trim();
}
