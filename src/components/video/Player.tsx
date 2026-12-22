import { useCallback, useEffect, useRef, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { duration, signedVideoUrl, type Video } from '../../lib/videos';
import { Icon } from '../Icon';
import { Button } from '../ui';

interface PlayerProps { video: Video; /** Reprendre à cette seconde */ start: number; /** Enregistrer la progression */ track: boolean; onCompleted?: () => void }

/** Seconde de reprise, ou 0 si la vidéo est à peine commencée ou presque finie. */
const resumeAt = (start: number, length: number | null) => (start > 5 && (!length || start < length * 0.95) ? Math.floor(start) : 0);

/** Compte le temps réellement regardé et l'enregistre toutes les 15 secondes, à la pause, à la fin et en quittant la page. */
function useWatch(videoId: string, track: boolean, onCompleted?: () => void) {
  const s = useRef({ at: -1, length: 0, watched: 0, saved: 0, done: false });
  const finished = useRef(onCompleted);
  finished.current = onCompleted;

  // Jeton gardé à portée : en quittant la page, il n'est plus temps de le demander
  const token = useRef('');
  const refresh = useCallback(() => { void supabase.auth.getSession().then(({ data }) => { token.current = data.session?.access_token ?? ''; }); }, []);
  useEffect(() => { if (track) refresh(); }, [track, refresh]);

  const save = useCallback(async (leaving = false) => {
    const c = s.current;
    if (!track || c.at < 0 || !c.length || (c.watched < 1 && Math.abs(c.at - c.saved) < 2)) return;
    const watched = Math.round(c.watched);
    c.watched = 0; c.saved = c.at;
    const args = { p_video: videoId, p_position: Math.round(c.at), p_duration: Math.round(c.length), p_watched: watched };
    if (leaving && token.current) {
      // « keepalive » : l'envoi se termine même si l'onglet se ferme
      void fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/rpc/save_video_progress`, {
        method: 'POST', keepalive: true, body: JSON.stringify(args),
        headers: { 'content-type': 'application/json', apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, authorization: `Bearer ${token.current}` },
      }).catch(() => { c.watched += watched; });
      return;
    }
    refresh();
    const { data, error } = await supabase.rpc('save_video_progress', args);
    if (error) c.watched += watched;   // hors connexion : renvoyé avec le prochain enregistrement
    else if (data && !c.done) { c.done = true; finished.current?.(); }
  }, [videoId, track, refresh]);

  /** Appelé à chaque avancée du lecteur. Un saut dans la vidéo n'est pas du temps regardé. */
  const tick = useCallback((position: number, length: number) => {
    const c = s.current;
    const step = position - c.at;
    if (c.at >= 0 && step > 0 && step < 5) c.watched += step;
    c.at = position; c.length = length || c.length;
    if (c.watched >= 15) void save();
  }, [save]);

  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') void save(true); };
    document.addEventListener('visibilitychange', onHide);
    return () => { document.removeEventListener('visibilitychange', onHide); void save(); };
  }, [save]);
  return { tick, save };
}

export function VideoPlayer(props: PlayerProps) {
  return props.video.source === 'youtube' ? <YouTubePlayer key={props.video.youtube_id} {...props} /> : <HostedPlayer key={props.video.file_path} {...props} />;
}

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];

/** Vidéo envoyée par un intervenant : lecteur du navigateur, avec adresse temporaire, reprise, vitesse et sous-titres. */
function HostedPlayer({ video, start, track, onCompleted }: PlayerProps) {
  const el = useRef<HTMLVideoElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [captions, setCaptions] = useState<string | null>(null);
  const [speed, setSpeed] = useState(1);
  const from = resumeAt(start, video.duration_s);
  const resume = useRef(from);
  const retried = useRef(0);
  const { tick, save } = useWatch(video.id, track, onCompleted);

  const load = useCallback(async () => {
    setError(null);
    try { setSrc(await signedVideoUrl(video.file_path!)); } catch (e) { setError((e as Error).message); }
  }, [video.file_path]);
  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!video.subtitles_path) return;
    let url = '', gone = false;
    void supabase.storage.from('videos').download(video.subtitles_path).then(({ data }) => {
      if (!data || gone) return;
      url = URL.createObjectURL(new Blob([data], { type: 'text/vtt' }));
      setCaptions(url);
    });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [video.subtitles_path]);

  // L'adresse expire après deux heures : on en demande une nouvelle, sans perdre la position
  const onError = () => {
    if (retried.current++ < 2) { resume.current = el.current?.currentTime || resume.current; void load(); }
    else setError('La lecture a échoué. Vérifiez votre connexion puis réessayez.');
  };

  if (error) {
    return <div className="video-msg" role="alert"><Icon name="cloud_off" /><p>{error}</p>
      <Button variant="secondary" onClick={() => { retried.current = 0; void load(); }}>Réessayer</Button></div>;
  }
  return (
    <div>
      <div className="video">
        {src && (
          <video ref={el} src={src} controls playsInline preload="metadata" poster={video.thumb ?? undefined} controlsList="nodownload" aria-label={video.title}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (resume.current) v.currentTime = resume.current;
              v.playbackRate = speed;
            }}
            onPlaying={() => { retried.current = 0; }}
            onTimeUpdate={(e) => { if (!e.currentTarget.seeking) tick(e.currentTarget.currentTime, Number.isFinite(e.currentTarget.duration) ? e.currentTarget.duration : video.duration_s ?? 0); }}
            onPause={() => void save()} onEnded={() => void save()} onError={onError}>
            {captions && <track kind="captions" src={captions} srcLang={video.language === 'autre' ? 'fr' : video.language} label="Sous-titres" default />}
          </video>
        )}
      </div>
      <div className="video-bar">
        <label className="small">Vitesse{' '}
          <select value={speed} onChange={(e) => { const r = Number(e.target.value); setSpeed(r); if (el.current) el.current.playbackRate = r; }}>
            {SPEEDS.map((r) => <option key={r} value={r}>{r === 1 ? 'Normale' : `× ${String(r).replace('.', ',')}`}</option>)}
          </select>
        </label>
        {from > 0 && <span className="small muted">Reprise à {duration(from)}</span>}
      </div>
    </div>
  );
}

const YT = 'https://www.youtube-nocookie.com';
const YT_ERRORS: Record<number, string> = {
  2: 'L’adresse de cette vidéo n’est pas valable.', 5: 'Le lecteur YouTube a rencontré un problème.',
  100: 'Cette vidéo a été supprimée ou rendue privée sur YouTube.',
  101: 'L’auteur de cette vidéo ne permet pas de la lire en dehors de YouTube.', 150: 'L’auteur de cette vidéo ne permet pas de la lire en dehors de YouTube.',
};

/** Lecteur officiel de YouTube, sans cookie, chargé seulement quand on appuie sur Lecture.
 *  La progression est lue dans les messages que ce lecteur envoie à la page : aucun script de YouTube n'est chargé ici. */
export function YouTubePlayer({ video, start, track, onCompleted, onUnavailable, onLength }:
  PlayerProps & { onUnavailable?: (reason: string) => void; onLength?: (seconds: number) => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { tick, save } = useWatch(video.id, track, onCompleted);
  const length = useRef(0);
  const unavailable = useRef(onUnavailable);
  unavailable.current = onUnavailable;
  const known = useRef(onLength);
  known.current = onLength;

  useEffect(() => {
    if (!playing) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== YT || e.source !== frame.current?.contentWindow || typeof e.data !== 'string') return;
      let m: { event?: string; info?: { currentTime?: number; duration?: number; playerState?: number } | number };
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.event === 'onError') {
        const text = YT_ERRORS[Number(m.info)] ?? 'Cette vidéo YouTube ne peut pas être lue ici.';
        setError(text); unavailable.current?.(text);
      } else if ((m.event === 'infoDelivery' || m.event === 'initialDelivery') && typeof m.info === 'object' && m.info) {
        if (m.info.duration && m.info.duration !== length.current) { length.current = m.info.duration; known.current?.(Math.round(m.info.duration)); }
        if (typeof m.info.currentTime === 'number') tick(m.info.currentTime, length.current);
        if (m.info.playerState === 0 || m.info.playerState === 2) void save();   // fin ou pause
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [playing, tick, save]);

  const listen = () => {
    const say = (o: object) => frame.current?.contentWindow?.postMessage(JSON.stringify({ id: 1, channel: 'widget', ...o }), YT);
    say({ event: 'listening' });
    say({ event: 'command', func: 'addEventListener', args: ['onError'] });
  };
  const from = resumeAt(start, video.duration_s);
  const watch = `https://www.youtube.com/watch?v=${video.youtube_id}`;
  const params = new URLSearchParams({ autoplay: '1', rel: '0', playsinline: '1', enablejsapi: '1', origin: location.origin, hl: 'fr', ...(from ? { start: String(from) } : {}) });

  if (error) {
    return <div className="video-msg" role="alert"><Icon name="cloud_off" /><p>{error}</p>
      <a className="btn btn-secondary" href={watch} target="_blank" rel="noopener noreferrer">Ouvrir sur YouTube</a></div>;
  }
  return (
    <div>
      <div className="video">
        {playing ? (
          <iframe ref={frame} src={`${YT}/embed/${video.youtube_id}?${params}`} title={video.title} onLoad={listen} allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; gyroscope; picture-in-picture; fullscreen" />
        ) : (
          <button type="button" className="video-start" onClick={() => setPlaying(true)} aria-label={`Lire la vidéo : ${video.title}`}>
            {video.thumb && <img src={video.thumb} alt="" referrerPolicy="no-referrer" />}
            <span className="video-play" aria-hidden><svg viewBox="0 0 24 24" width="30" height="30"><path d="M8 5v14l11-7z" fill="currentColor" /></svg></span>
          </button>
        )}
      </div>
      <div className="video-bar">
        <span className="small muted">{from > 0 ? `Reprise à ${duration(from)} · ` : ''}Lecteur YouTube : vitesse et sous-titres dans ses réglages.</span>
        <a className="small" href={watch} target="_blank" rel="noopener noreferrer">Ouvrir sur YouTube</a>
      </div>
    </div>
  );
}
