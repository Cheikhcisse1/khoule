import { useState } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fetchOrdered, fetchVideos, VIDEO_STATUS, type Video } from '../../lib/videos';
import type { Course } from '../../lib/types';
import { VideoRow } from '../video/VideoCard';
import { Badge, Button, ConfirmButton, Empty, ErrorBox, Modal, Spinner, useAction } from '../ui';

interface Line { video_id: string; lesson_id: string | null }

/** Vidéos d'un cours, rangées par leçon. La même vidéo peut servir dans plusieurs cours : seul le lien est enregistré. */
export function VideosPanel({ course, manage }: { course: Course; manage: boolean; userId: string }) {
  const { run } = useAction();
  const [adding, setAdding] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => {
    const [links, lessons] = await Promise.all([
      supabase.from('video_courses').select('video_id, lesson_id').eq('course_id', course.id).order('created_at').then(must),
      supabase.from('lessons').select('id, title').eq('course_id', course.id).order('position').then(must),
    ]);
    const lines = links as Line[];
    return { lines, lessons: lessons as { id: string; title: string }[], videos: await fetchOrdered(lines.map((l) => l.video_id)) };
  }, [course.id]);
  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const lessonOf = new Map(data.lines.map((l) => [l.video_id, l.lesson_id]));
  const groups = [...data.lessons.map((l) => ({ id: l.id as string | null, title: l.title })), { id: null, title: 'Autres vidéos du cours' }]
    .map((g) => ({ ...g, videos: data.videos.filter((v) => (lessonOf.get(v.id) ?? null) === g.id) })).filter((g) => g.videos.length);
  const move = (v: Video, lesson: string | null) => run(async () => {
    must(await supabase.from('video_courses').update({ lesson_id: lesson }).eq('course_id', course.id).eq('video_id', v.id)); await reload();
  }, 'Vidéo rangée.');

  return (
    <div className="stack">
      {manage && (
        <div className="panel-actions">
          <Button variant="secondary" onClick={() => setAdding(true)}>Choisir une vidéo existante</Button>
          <Link className="btn btn-primary" to={`/videos/nouvelle?cours=${course.id}`}>+ Ajouter une vidéo de cours</Link>
        </div>
      )}
      {data.videos.length === 0 && <Empty icon="movie" title="Aucune vidéo pour le moment" />}
      {groups.map((g) => (
        <section key={g.id ?? 'autres'}>
          {(groups.length > 1 || g.id) && <h3 className="video-group" style={{ marginTop: 0 }}>{g.title}</h3>}
          <ul className="video-list">
            {g.videos.map((v) => (
              <VideoRow key={v.id} video={v}>
                {v.status !== 'published' && <Badge tone={VIDEO_STATUS[v.status].tone}>{VIDEO_STATUS[v.status].label}</Badge>}
                {manage && (
                  <>
                    {data.lessons.length > 0 && (
                      <select value={lessonOf.get(v.id) ?? ''} style={{ width: 'auto', maxWidth: 200 }} aria-label={`Leçon de la vidéo ${v.title}`} onChange={(e) => void move(v, e.target.value || null)}>
                        <option value="">Sans leçon précise</option>{data.lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
                      </select>
                    )}
                    <ConfirmButton variant="ghost" message="Retirer cette vidéo du cours ? Elle reste dans la bibliothèque." onConfirm={() => void run(async () => {
                      must(await supabase.from('video_courses').delete().eq('course_id', course.id).eq('video_id', v.id)); await reload();
                    }, 'Vidéo retirée du cours.')}>Retirer</ConfirmButton>
                  </>
                )}
              </VideoRow>
            ))}
          </ul>
        </section>
      ))}
      {adding && <PickVideo course={course} used={data.lines.map((l) => l.video_id)} onClose={() => setAdding(false)} onAdded={reload} />}
    </div>
  );
}

function PickVideo({ course, used, onClose, onAdded }: { course: Course; used: string[]; onClose: () => void; onAdded: () => Promise<unknown> | void }) {
  const { run, busy } = useAction();
  const [q, setQ] = useState('');
  const { data, error, loading } = useLoad(() => fetchVideos({ level: String(course.class_id), subjectId: String(course.subject_id), q, limit: 40 }), [q]);
  const list = (data ?? []).filter((v) => !used.includes(v.id));
  return (
    <Modal open onClose={onClose} title="Choisir une vidéo" wide>
      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher…" aria-label="Rechercher une vidéo" />
      {error ? <ErrorBox error={error} /> : loading && !data ? <Spinner /> : list.length === 0
        ? <Empty icon="movie" title="Aucune autre vidéo publiée pour cette classe et cette matière" /> : (
          <ul className="video-list">
            {list.map((v) => (
              <VideoRow key={v.id} video={v}><Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
                must(await supabase.from('video_courses').insert({ video_id: v.id, course_id: course.id })); await onAdded();
              }, 'Vidéo ajoutée au cours.')}>Ajouter</Button></VideoRow>
            ))}
          </ul>
        )}
    </Modal>
  );
}
