import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { formatDate } from '../../lib/format';
import { fetchVideos, VIDEO_STATUS, type VideoStatus } from '../../lib/videos';
import { verifyYouTube } from '../../lib/youtube';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, Empty, ErrorBox, Spinner, useAction, useToast } from '../../components/ui';
import { VideoRow } from '../../components/video/VideoCard';

interface Stat { video_id: string; viewers: number; completions: number; watched_min: number }

/** Vidéos de l'intervenant, avec leur statut et leurs consultations (des totaux, jamais de noms). */
export function MyVideos() {
  const { profile } = useAuth();
  const [status, setStatus] = useState<VideoStatus | ''>('');
  const { data, error, loading, reload } = useLoad(async () => {
    const [videos, stats] = await Promise.all([fetchVideos({ authorId: profile!.id, limit: 300 }), supabase.rpc('video_stats').then(must)]);
    return { videos, stats: new Map((stats as Stat[]).map((s) => [s.video_id, s])) };
  }, [profile!.id]);
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const count = (s: VideoStatus) => data.videos.filter((v) => v.status === s).length;
  const list = data.videos.filter((v) => !status || v.status === status);
  return (
    <Card title="Mes publications" actions={<Link to="/videos/nouvelle">+ Ajouter une vidéo</Link>}>
      {data.videos.length === 0 ? <Empty icon="movie" title="Vous n’avez pas encore ajouté de vidéo"><Link to="/videos/nouvelle">Ajouter une vidéo de cours</Link></Empty> : (
        <>
          <div className="chips filter">
            <button className={`chip ${!status ? 'on' : ''}`} aria-pressed={!status} onClick={() => setStatus('')}>Toutes ({data.videos.length})</button>
            {(Object.keys(VIDEO_STATUS) as VideoStatus[]).filter(count).map((s) => (
              <button key={s} className={`chip ${status === s ? 'on' : ''}`} aria-pressed={status === s} onClick={() => setStatus(s)}>{VIDEO_STATUS[s].label} ({count(s)})</button>
            ))}
          </div>
          <ul className="video-list">
            {list.map((v) => {
              const s = data.stats.get(v.id);
              return (
                <VideoRow key={v.id} video={v}>
                  {v.unavailable_at && <Badge tone="danger">Indisponible sur YouTube</Badge>}
                  {s && Number(s.viewers) > 0 && <span className="small muted">{s.viewers} vue(s) · {s.completions} terminée(s) · {s.watched_min} min</span>}
                  <Badge tone={VIDEO_STATUS[v.status].tone}>{VIDEO_STATUS[v.status].label}</Badge>
                  <Link className="btn btn-ghost" to={`/videos/${v.id}/modifier`} aria-label={`Modifier : ${v.title}`} title="Modifier"><Icon name="edit" /></Link>
                </VideoRow>
              );
            })}
          </ul>
        </>
      )}
    </Card>
  );
}

/** Administration : vidéos à examiner, puis toutes les autres par statut. */
export function ReviewQueue() {
  const [status, setStatus] = useState<VideoStatus>('pending');
  const { data, error, loading, reload } = useLoad(() => fetchVideos({ status, limit: 200 }), [status]);
  const { busy, run } = useAction();
  const toast = useToast();
  const verify = () => run(async () => {
    let from: number | null = 0, checked = 0, missing = 0;
    while (from !== null) { const r = await verifyYouTube(from); checked += r.checked; missing += r.missing; from = r.next; }
    toast(checked ? `${checked} vidéo(s) YouTube contrôlée(s), ${missing} indisponible(s).` : 'Aucune vidéo YouTube à contrôler.');
    await reload();
  });
  return (
    <Card title="Vidéos par statut" actions={<Button variant="ghost" loading={busy} onClick={() => void verify()}>Contrôler les vidéos YouTube</Button>}>
      <div className="chips filter">
        {(['pending', 'approved', 'published', 'rejected', 'draft', 'archived'] as VideoStatus[]).map((s) => (
          <button key={s} className={`chip ${status === s ? 'on' : ''}`} aria-pressed={status === s} onClick={() => setStatus(s)}>{VIDEO_STATUS[s].label}</button>
        ))}
      </div>
      {loading ? <Spinner /> : error || !data ? <ErrorBox error={error ?? ''} onRetry={reload} /> : data.length === 0
        ? <Empty icon="task_alt" title={status === 'pending' ? 'Aucune vidéo à examiner' : 'Aucune vidéo avec ce statut'} /> : (
          <ul className="video-list">
            {data.map((v) => (
              <VideoRow key={v.id} video={v}>
                {v.unavailable_at && <Badge tone="danger">Indisponible sur YouTube</Badge>}
                <span className="small muted">{formatDate(v.updated_at)}</span>
                <Link className={`btn ${status === 'pending' ? 'btn-primary' : 'btn-ghost'}`} to={`/videos/${v.id}`}>{status === 'pending' ? 'Examiner' : 'Ouvrir'}</Link>
              </VideoRow>
            ))}
          </ul>
        )}
    </Card>
  );
}
