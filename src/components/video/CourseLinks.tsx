import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import type { Video } from '../../lib/videos';
import { Button, Empty, ErrorBox, Modal, Spinner, useAction } from '../ui';

interface MyCourse { id: string; title: string; class: { code: string } | null; lessons: { id: string; title: string; position: number }[] }

/** Cours que l'utilisateur gère : les siens, ou ceux de la classe pour l'administration. */
export async function fetchMyCourses(userId: string, admin: boolean, classId?: number): Promise<MyCourse[]> {
  let q = supabase.from('courses').select('id,title,class:classes(code),lessons(id,title,position)').neq('status', 'archived').order('title').limit(200);
  q = admin ? (classId ? q.eq('class_id', classId) : q) : q.eq('instructor_id', userId);
  return must(await q) as unknown as MyCourse[];
}

/** Associe une vidéo à un ou plusieurs cours (et à une leçon). Le fichier n'est jamais copié. */
export function CourseLinksModal({ video, onClose }: { video: Video; onClose: () => void }) {
  const { profile } = useAuth();
  const { run } = useAction();
  const { data, error, loading, reload } = useLoad(async () => {
    const [courses, links] = await Promise.all([
      fetchMyCourses(profile!.id, profile!.role === 'admin', video.class_id),
      supabase.from('video_courses').select('course_id, lesson_id').eq('video_id', video.id).then(must),
    ]);
    return { courses, links: new Map((links as { course_id: string; lesson_id: string | null }[]).map((l) => [l.course_id, l.lesson_id])) };
  }, [video.id]);
  const [busy, setBusy] = useState('');
  const act = (course: string, fn: () => Promise<unknown>, done: string) => { setBusy(course); void run(async () => { await fn(); await reload(); }, done).finally(() => setBusy('')); };

  return (
    <Modal open onClose={onClose} title="Utiliser dans mes cours" wide>
      <p className="muted small">Les élèves inscrits retrouvent la vidéo dans l’onglet « Vidéos » du cours, et sous la leçon choisie.
        {video.status !== 'published' && ' Ils la verront une fois la vidéo publiée.'}</p>
      {loading && !data ? <Spinner /> : error || !data ? <ErrorBox error={error ?? ''} onRetry={reload} /> : data.courses.length === 0
        ? <Empty icon="menu_book" title="Aucun cours à associer">{profile!.role === 'admin' ? 'Il n’y a pas encore de cours pour cette classe.' : 'Créez d’abord un cours.'}</Empty> : (
          <ul className="list">
            {data.courses.map((c) => {
              const on = data.links.has(c.id);
              const lessons = [...c.lessons].sort((a, b) => a.position - b.position);
              return (
                <li key={c.id} className="list-row" style={{ flexWrap: 'wrap' }}>
                  <label className="check"><input type="checkbox" checked={on} disabled={!!busy} onChange={() => act(c.id, async () => {
                    if (on) must(await supabase.from('video_courses').delete().eq('video_id', video.id).eq('course_id', c.id));
                    else must(await supabase.from('video_courses').insert({ video_id: video.id, course_id: c.id }));
                  }, on ? 'Vidéo retirée du cours.' : 'Vidéo ajoutée au cours.')} /><span><strong>{c.title}</strong> <span className="small muted">{c.class?.code}</span></span></label>
                  {on && lessons.length > 0 && (
                    <select style={{ width: 'auto', maxWidth: '100%' }} value={data.links.get(c.id) ?? ''} disabled={!!busy} aria-label={`Leçon du cours ${c.title}`} onChange={(e) => {
                      const lesson = e.target.value || null;
                      act(c.id, async () => must(await supabase.from('video_courses').update({ lesson_id: lesson }).eq('video_id', video.id).eq('course_id', c.id)), 'Leçon enregistrée.');
                    }}>
                      <option value="">Sans leçon précise</option>
                      {lessons.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      <div className="modal-actions"><Button onClick={onClose}>Terminé</Button></div>
    </Modal>
  );
}
