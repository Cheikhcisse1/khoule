import { useState } from 'react';
import { duration, LANGUAGES } from '../../lib/videos';
import { checkYouTube, searchYouTube, YouTubeError, youtubeId, youtubeSearchPage, type YouTubeVideo } from '../../lib/youtube';
import { Icon } from '../Icon';
import { Button, Field } from '../ui';

export interface Picked { id: string; title?: string; channel?: string; description?: string; duration_s?: number | null; /** Vérifiée auprès de YouTube */ checked: boolean }

/** Choisir une vidéo YouTube : coller son adresse (toujours possible), ou chercher si la recherche est activée. */
export function YouTubeFinder({ value, onPick, suggestion }: { value: string; onPick: (v: Picked) => void; suggestion: string }) {
  const [url, setUrl] = useState(value ? `https://www.youtube.com/watch?v=${value}` : '');
  const [q, setQ] = useState('');
  const [language, setLanguage] = useState('fr');
  const [busy, setBusy] = useState<'url' | 'search' | ''>('');
  const [error, setError] = useState('');
  const [found, setFound] = useState<{ videos: YouTubeVideo[]; next: string | null } | null>(null);

  const check = async () => {
    setError('');
    const id = youtubeId(url);
    if (!id) return setError('Ce lien n’est pas une adresse de vidéo YouTube.');
    setBusy('url');
    try { onPick({ ...(await checkYouTube(id)), checked: true }); }
    catch (e) {
      if (e instanceof YouTubeError && e.code === 'unavailable') setError(e.message);
      else {   // vérification impossible : la vidéo reste utilisable, l'aperçu dira si elle se lit
        onPick({ id, checked: false });
        setError('La vérification automatique ne répond pas. Regardez l’aperçu ci-dessous et écrivez le titre vous-même.');
      }
    } finally { setBusy(''); }
  };
  const search = async (pageToken?: string) => {
    setError('');
    const text = q.trim() || suggestion;
    if (text.length < 3) return setError('Écrivez au moins un mot : la notion, le chapitre ou la matière.');
    setBusy('search');
    try {
      const r = await searchYouTube({ q: text, language: language === 'autre' ? undefined : language, pageToken });
      setFound((f) => pageToken && f ? { videos: [...f.videos, ...r.videos.filter((v) => !f.videos.some((x) => x.id === v.id))], next: r.next } : r);
    } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const enter = (fn: () => void) => (e: React.KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } };

  return (
    <fieldset className="fieldset"><legend>Vidéo YouTube</legend>
      <Field label="Coller le lien de la vidéo" hint="La vidéo reste sur YouTube et se lit dans son lecteur officiel, sans être copiée.">
        <span className="input-group">
          <input type="text" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={enter(() => void check())} placeholder="https://www.youtube.com/watch?v=…" />
          <Button type="button" variant="secondary" loading={busy === 'url'} disabled={!url.trim()} onClick={() => void check()}>Vérifier</Button>
        </span>
      </Field>
      <div className="row" role="search">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={enter(() => void search())} placeholder={suggestion || 'Ou chercher : notion, chapitre…'} aria-label="Chercher sur YouTube" style={{ flex: '1 1 220px', width: 'auto' }} />
        <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Langue des vidéos" style={{ width: 'auto' }}>
          {Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{k === 'autre' ? 'Toutes les langues' : v}</option>)}
        </select>
        <Button type="button" variant="secondary" loading={busy === 'search'} onClick={() => void search()}><Icon name="search" /> Chercher</Button>
      </div>
      {error && <div className="warn-box" role="alert">{error}{' '}
        <a href={youtubeSearchPage(q.trim() || suggestion)} target="_blank" rel="noopener noreferrer">Chercher sur YouTube</a></div>}
      {found && (found.videos.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Aucune vidéo trouvée. Essayez d’autres mots.</p> : (
        <>
          <ul className="yt-results">
            {found.videos.map((v) => (
              <li key={v.id}>
                <img src={v.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" />
                <div><strong className="clamp-2">{v.title}</strong><span className="small muted">{v.channel}{v.duration_s ? ` · ${duration(v.duration_s)}` : ''}</span></div>
                <Button type="button" variant={v.id === value ? 'primary' : 'ghost'} onClick={() => { setUrl(`https://www.youtube.com/watch?v=${v.id}`); setError(''); onPick({ ...v, checked: true }); }}>{v.id === value ? 'Choisie' : 'Choisir'}</Button>
              </li>
            ))}
          </ul>
          {found.next && <Button type="button" variant="ghost" loading={busy === 'search'} onClick={() => void search(found.next!)}>Plus de résultats</Button>}
        </>
      ))}
    </fieldset>
  );
}
