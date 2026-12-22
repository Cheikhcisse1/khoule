import { Link } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { timeAgo } from '../../lib/format';
import { fetchOrdered } from '../../lib/videos';
import { Icon } from '../../components/Icon';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Progress, Spinner, StatCard, useAction } from '../../components/ui';
import { VideoRow } from '../../components/video/VideoCard';

interface Row { video_id: string; watched_s: number; completed: boolean; updated_at: string; video: { subject_id: number } | null }

/** Historique et progression : visibles de leur seul propriétaire. */
export function MyTracking() {
  const { profile, student } = useAuth();
  const { run } = useAction();
  const { data, error, loading, reload } = useLoad(async () => {
    const mine = student?.class_id;
    const [rows, available, favorites, lessons] = await Promise.all([
      supabase.from('video_progress').select('video_id,watched_s,completed,updated_at,video:videos(subject_id)').order('updated_at', { ascending: false }).limit(1000).then(must),
      mine ? supabase.from('videos').select('id,subject_id,subject:subjects(name)').eq('status', 'published').eq('class_id', mine).limit(1000).then(must) : [],
      supabase.from('favorites').select('ref_id', { count: 'exact', head: true }).eq('kind', 'video').then((r) => r.count ?? 0),
      profile!.role === 'student' ? supabase.from('lesson_progress').select('lesson_id', { count: 'exact', head: true }).eq('student_id', profile!.id).then((r) => r.count ?? 0) : null,
    ]);
    const history = rows as unknown as Row[];
    const done = new Set(history.filter((r) => r.completed).map((r) => r.video_id));
    const subjects = new Map<number, { name: string; total: number; done: number }>();
    for (const v of available as unknown as { id: string; subject_id: number; subject: { name: string } }[]) {
      const s = subjects.get(v.subject_id) ?? { name: v.subject.name, total: 0, done: 0 };
      s.total++; if (done.has(v.id)) s.done++;
      subjects.set(v.subject_id, s);
    }
    return { history, done: done.size, favorites, lessons, subjects: [...subjects.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr')),
      videos: await fetchOrdered(history.slice(0, 50).map((r) => r.video_id)) };
  }, [profile!.id]);
  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const minutes = Math.round(data.history.reduce((n, r) => n + r.watched_s, 0) / 60);
  const at = new Map(data.history.map((r) => [r.video_id, r.updated_at]));
  const forget = (id?: string) => run(async () => {
    const q = supabase.from('video_progress').delete().eq('user_id', profile!.id);
    must(await (id ? q.eq('video_id', id) : q));
    await reload();
  }, id ? 'Vidéo retirée de l’historique.' : 'Historique effacé.');

  return (
    <>
      <div className="stats">
        <StatCard icon="movie" label="Vidéos commencées" value={data.history.length} />
        <StatCard icon="task_alt" label="Vidéos terminées" value={data.done} tone="gold" />
        {data.lessons !== null && <StatCard icon="menu_book" label="Leçons terminées" value={data.lessons} tone="clay" />}
        <StatCard icon="schedule" label="Temps regardé" value={minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, '0')}`} tone="blue" />
      </div>
      {data.subjects.length > 0 && (
        <Card title="Progression par matière">
          <ul className="list">
            {data.subjects.map((s) => (
              <li key={s.name} className="progress-row"><strong>{s.name}</strong>
                <span className="small muted">{s.done} vidéo(s) terminée(s) sur {s.total} dans ta classe</span><Progress value={s.done} max={s.total} /></li>
            ))}
          </ul>
        </Card>
      )}
      <Card title="Mon historique" actions={<Link to="/favoris"><Icon name="star" /> Favoris ({data.favorites})</Link>}>
        {data.videos.length ? (
          <ul className="video-list">
            {data.videos.map((v) => (
              <VideoRow key={v.id} video={v}>
                {v.progress[0]?.completed && <Badge tone="success">Terminée</Badge>}
                <span className="small muted">{timeAgo(at.get(v.id)!)}</span>
                <Button variant="ghost" aria-label={`Retirer de l’historique : ${v.title}`} title="Retirer de l’historique" onClick={() => void forget(v.id)}><Icon name="close" /></Button>
              </VideoRow>
            ))}
          </ul>
        ) : <Empty icon="movie" title="Aucune vidéo regardée pour le moment"><Link to="/videos">Voir les vidéos</Link></Empty>}
        <p className="small muted">Vous seul voyez cet historique. Une vidéo est terminée quand au moins 80 % a vraiment été regardé.</p>
        {data.history.length > 0 && <ConfirmButton variant="ghost" message="Effacer tout l’historique de vos vidéos ? La reprise de lecture et la progression seront perdues." onConfirm={() => void forget()}>Tout effacer</ConfirmButton>}
      </Card>
    </>
  );
}
