// Edge Function : YouTube pour les cours vidéo (intervenants et administration seulement).
//  - action "check"  : titre, chaîne et disponibilité d'une vidéo (service public oEmbed, sans clé)
//  - action "search" : recherche dans YouTube (API officielle Data v3, secret YOUTUBE_API_KEY, offre gratuite)
//  - action "verify" : contrôle les vidéos YouTube déjà enregistrées et note celles qui ont disparu (administration)
// Aucune vidéo n'est téléchargée. La clé Google reste sur le serveur. Sans clé, la recherche répond « not_configured ».
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

const ALLOWED = ['https://khoule-education.vercel.app', 'http://localhost:5173', 'http://127.0.0.1:5173'];
const LIMIT_USER = Number(Deno.env.get('YOUTUBE_LIMIT_USER') || 20);    // recherches par personne et par jour
const LIMIT_TOTAL = Number(Deno.env.get('YOUTUBE_LIMIT_TOTAL') || 90);  // pour tout le site : reste sous le quota gratuit de Google
const CACHE_HOURS = 24;
const BATCH = 20;

class Fail extends Error { constructor(public code: string, public status = 400) { super(code); } }

const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && ALLOWED.includes(origin) ? origin : ALLOWED[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
});

const isId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9_-]{11}$/.test(v);
const thumb = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
const get = (url: string) => fetch(url, { signal: AbortSignal.timeout(8000) });

type State = { state: 'ok'; title: string; channel: string } | { state: 'gone' } | { state: 'unknown' };
/** oEmbed répond 200 si la vidéo est publique et intégrable, une erreur 4xx sinon. Une panne n'est jamais prise pour une suppression. */
async function lookup(id: string): Promise<State> {
  try {
    const r = await get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`);
    if (r.ok) { const d = await r.json(); return { state: 'ok', title: String(d.title ?? ''), channel: String(d.author_name ?? '') }; }
    await r.body?.cancel();
    return [400, 401, 403, 404].includes(r.status) ? { state: 'gone' } : { state: 'unknown' };
  } catch { return { state: 'unknown' }; }
}

/** « PT1H2M3S » en secondes. */
export function seconds(iso: string): number | null {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? '');
  if (!m) return null;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Number(m[4] ?? 0) || null;
}
/** L'API renvoie les titres avec des entités HTML. */
const plain = (s: string) => s.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

async function google(path: string, params: Record<string, string>, key: string) {
  const r = await get(`https://www.googleapis.com/youtube/v3/${path}?${new URLSearchParams({ ...params, key })}`);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) {
    const reason = d?.error?.errors?.[0]?.reason ?? '';
    console.error('youtube', path, r.status, reason);   // jamais l'adresse complète : elle contient la clé
    throw new Fail(/quota|rateLimit/i.test(reason) || r.status === 429 ? 'quota' : 'upstream', 502);
  }
  return d;
}

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin'));
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...h, 'content-type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: h });
  if (req.method !== 'POST') return reply({ code: 'method' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } } });
    const { data: me } = await caller.auth.getUser();
    if (!me?.user) throw new Fail('login_required', 401);
    // auth_role() tient compte du statut du compte et de la double vérification de l'administration
    const [{ data: admin }, { data: instructor }] = await Promise.all([caller.rpc('is_admin'), caller.rpc('is_active_instructor')]);
    if (!admin && !instructor) throw new Fail('forbidden', 403);
    const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    const body = await req.json().catch(() => null) as { action?: string; id?: unknown; q?: unknown; language?: unknown; pageToken?: unknown; from?: unknown } | null;

    if (body?.action === 'check') {
      if (!isId(body.id)) throw new Fail('bad_request');
      const v = await lookup(body.id);
      if (v.state === 'gone') throw new Fail('unavailable', 404);
      if (v.state === 'unknown') throw new Fail('upstream', 502);
      return reply({ id: body.id, title: v.title, channel: v.channel, thumb: thumb(body.id) });
    }

    if (body?.action === 'verify') {
      if (!admin) throw new Fail('forbidden', 403);
      const from = Math.max(0, Math.floor(Number(body.from) || 0));
      const { data, error } = await db.from('videos').select('id, youtube_id, unavailable_at').eq('source', 'youtube').neq('status', 'archived').order('id').range(from, from + BATCH - 1);
      if (error) throw error;
      const rows = (data ?? []) as { id: string; youtube_id: string; unavailable_at: string | null }[];
      const states = await Promise.all(rows.map((r) => lookup(r.youtube_id)));
      let missing = 0;
      for (const [i, r] of rows.entries()) {
        const s = states[i].state;
        if (s === 'gone') missing++;
        if ((s === 'gone' && !r.unavailable_at) || (s === 'ok' && r.unavailable_at)) {
          await db.from('videos').update({ unavailable_at: s === 'gone' ? new Date().toISOString() : null }).eq('id', r.id);
        }
      }
      return reply({ checked: rows.length, missing, next: rows.length === BATCH ? from + BATCH : null });
    }

    if (body?.action === 'search') {
      const key = Deno.env.get('YOUTUBE_API_KEY');
      if (!key) throw new Fail('not_configured', 503);
      const q = String(body.q ?? '').trim().slice(0, 150);
      if (q.length < 3) throw new Fail('bad_request');
      const language = /^(fr|en|ar|wo)$/.test(String(body.language)) ? String(body.language) : '';
      const page = /^[\w-]{1,40}$/.test(String(body.pageToken ?? '')) ? String(body.pageToken) : '';
      // Une même recherche faite par deux personnes n'est payée qu'une fois au quota
      const cacheKey = `${language}|${page}|${q.toLowerCase()}`;
      const { data: hit } = await db.from('youtube_cache').select('results, created_at').eq('key', cacheKey).maybeSingle();
      if (hit && Date.now() - new Date(hit.created_at).getTime() < CACHE_HOURS * 3600_000) return reply(hit.results);
      const { data: allowed, error } = await db.rpc('youtube_consume', { p_user: me.user.id, p_limit: LIMIT_USER, p_total: LIMIT_TOTAL });
      if (error) throw error;
      if (!allowed) throw new Fail('quota', 429);
      const found = await google('search', {
        part: 'snippet', type: 'video', q, maxResults: '12', videoEmbeddable: 'true', videoSyndicated: 'true', safeSearch: 'strict',
        ...(language ? { relevanceLanguage: language } : {}), ...(page ? { pageToken: page } : {}),
      }, key);
      // deno-lint-ignore no-explicit-any
      const items = ((found.items ?? []) as any[]).filter((i) => isId(i.id?.videoId) && i.snippet?.liveBroadcastContent !== 'upcoming');
      const details = items.length ? await google('videos', { part: 'contentDetails,status', id: items.map((i) => i.id.videoId).join(',') }, key) : { items: [] };
      // deno-lint-ignore no-explicit-any
      const by = new Map(((details.items ?? []) as any[]).map((d) => [d.id, d]));
      const videos = items.filter((i) => by.get(i.id.videoId)?.status?.embeddable).map((i) => ({
        id: i.id.videoId, title: plain(String(i.snippet.title ?? '')).slice(0, 150), channel: plain(String(i.snippet.channelTitle ?? '')).slice(0, 150),
        description: plain(String(i.snippet.description ?? '')).slice(0, 300), duration_s: seconds(by.get(i.id.videoId)?.contentDetails?.duration), thumb: thumb(i.id.videoId),
      }));
      const results = { videos, next: found.nextPageToken ?? null };
      await db.from('youtube_cache').upsert({ key: cacheKey, results, created_at: new Date().toISOString() });
      return reply(results);
    }
    throw new Fail('bad_request');
  } catch (e) {
    if (e instanceof Fail) return reply({ code: e.code }, e.status);
    console.error('youtube', (e as Error).message ?? 'erreur');
    return reply({ code: 'server_error' }, 500);
  }
});
