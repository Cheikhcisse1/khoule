import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { fileSize, formatDate } from '../../lib/format';
import { openFile } from '../../lib/storage';
import { fetchPath, fetchVideo, fetchVideos, LANGUAGES, loadCategories, seenPct, type VideoResource } from '../../lib/videos';
import { AskLink } from '../../components/course/ContentPanels';
import { FavoriteButton } from '../../components/Favorite';
import { Icon } from '../../components/Icon';
import { ReportButton } from '../../components/Report';
import { Badge, Button, Card, Empty, ErrorBox, RichText, Spinner, usePageTitle, useToast } from '../../components/ui';
import { CourseLinksModal } from '../../components/video/CourseLinks';
import { VideoPlayer } from '../../components/video/Player';
import { VideoStatusPanel } from '../../components/video/Review';
import { VideoRow, videoAuthor } from '../../components/video/VideoCard';

interface Linked { course: { id: string; title: string } | null; lesson: { id: string; title: string } | null }

export function VideoPage() {
  const { id = '' } = useParams();
  const [params] = useSearchParams();
  const pathId = params.get('parcours');
  const { profile } = useAuth();
  const toast = useToast();
  const [linking, setLinking] = useState(false);
  const [finished, setFinished] = useState('');
  const staff = profile!.role !== 'student';

  const { data, error, loading, reload } = useLoad(async () => {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return { video: null };
    const video = await fetchVideo(id);
    if (!video) return { video: null };
    const [resources, links, same, categories, path] = await Promise.all([
      supabase.from('video_resources').select('*').eq('video_id', id).order('created_at').then(must),
      supabase.from('video_courses').select('course:courses(id,title), lesson:lessons(id,title)').eq('video_id', id).then(must),
      fetchVideos({ level: String(video.class_id), subjectId: String(video.subject_id), excludeId: id, limit: 12 }),
      loadCategories(), pathId ? fetchPath(pathId).catch(() => null) : null,
    ]);
    const linked = (links as unknown as Linked[]).filter((l) => l.course);
    const lessons = linked.flatMap((l) => (l.lesson ? [l.lesson.id] : []));
    const quizzes = lessons.length ? must(await supabase.from('quizzes').select('id,title').eq('published', true).in('lesson_id', lessons)) as { id: string; title: string }[] : [];
    // Même chapitre d'abord, puis le reste de la matière
    const more = [...same].sort((a, b) => Number(b.chapter === video.chapter && !!b.chapter) - Number(a.chapter === video.chapter && !!a.chapter)).slice(0, 5);
    return { video, resources: resources as VideoResource[], linked, quizzes, more, path, category: categories.find((c) => c.id === video.category_id)?.name };
  }, [id, pathId]);
  usePageTitle(data?.video?.title);

  if (loading && data?.video?.id !== id) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.video) return <Card><Empty icon="lock" title="Vidéo introuvable ou non accessible"><Link to="/videos">Retour aux cours vidéo</Link></Empty></Card>;

  const { video, resources, linked, quizzes, more, path, category } = data as Required<typeof data> & { video: NonNullable<typeof data.video> };
  const own = video.author_id === profile!.id || profile!.role === 'admin';
  const at = path ? path.videos.findIndex((v) => v.id === id) : -1;
  const next = at >= 0 ? path!.videos[at + 1] : undefined;
  const done = seenPct(video) === 100 || finished === id;
  const start = video.progress[0] && !video.progress[0].completed ? video.progress[0].position_s : 0;
  const open = (r: VideoResource) => openFile('videos', r.file_path!).catch((e: Error) => toast(e.message, 'error'));

  return (
    <>
      <p className="small"><Link to={pathId && path ? `/videos/parcours/${pathId}` : '/videos'}>← {path ? path.path.title : 'Cours vidéo'}</Link></p>
      <div className="video-layout">
        <div className="video-main">
          {video.source === 'upload' && !video.file_path
            ? <div className="video-msg"><Icon name="movie" /><p>Aucun fichier n’a encore été envoyé pour cette vidéo.</p></div>
            : video.unavailable_at
              ? <div className="video-msg" role="alert"><Icon name="cloud_off" /><p>Cette vidéo n’est plus disponible sur YouTube.</p></div>
              : <VideoPlayer key={video.id} video={video} start={start} track={video.status === 'published'} onCompleted={() => setFinished(id)} />}
          {done && (
            <div className="alert alert-success" role="status" style={{ marginBottom: 0 }}>
              <span><strong>Vidéo terminée.</strong> {resources.some((r) => r.kind === 'exercise') || quizzes.length ? 'Passez maintenant aux exercices.' : ''}</span>
              {next && <Link className="btn btn-primary" to={`/videos/${next.id}?parcours=${pathId}`}>Vidéo suivante</Link>}
            </div>
          )}
          <div>
            <h1 className="video-title">{video.title}</h1>
            <p className="muted">
              {video.source === 'youtube' ? <>Chaîne : {videoAuthor(video)}</> : video.author ? <>Par <Link to={`/intervenants/${video.author_id}`}>{videoAuthor(video)}</Link></> : videoAuthor(video)}
              {video.published_at && ` · ${formatDate(video.published_at)}`}
            </p>
            <div className="row">
              <Badge color={video.subject?.color}>{video.subject?.name}</Badge><Badge>{video.class?.name}</Badge>
              {video.chapter && <Badge>{video.chapter}</Badge>}{category && <Badge tone="info">{category}</Badge>}
              {video.language !== 'fr' && <Badge>{LANGUAGES[video.language]}</Badge>}{video.source === 'youtube' && <Badge>YouTube</Badge>}
            </div>
          </div>
          <div className="row">
            <FavoriteButton kind="video" id={video.id} title={video.title} withLabel />
            {video.status === 'published' && video.transcript && <AskLink doc={`video:${video.id}`} label="Questions sur cette vidéo" />}
            {staff && (video.status === 'published' || own) && <Button variant="ghost" onClick={() => setLinking(true)}><Icon name="menu_book" /> Utiliser dans mes cours</Button>}
            {own && <Link className="btn btn-ghost" to={`/videos/${video.id}/modifier`}><Icon name="edit" /> Modifier</Link>}
            <ReportButton kind="video" id={video.id} authorId={video.author_id} />
          </div>
          <VideoStatusPanel video={video} courses={linked.length} onChange={reload} />
          {(video.description || video.notions.length > 0) && (
            <Card title="À propos de cette vidéo">
              <RichText text={video.description} />
              {video.notions.length > 0 && <p className="chips" style={{ margin: video.description ? '.75rem 0 0' : 0 }}>{video.notions.map((n) => <Link key={n} className="chip" to={`/videos?espace=${video.source === 'youtube' ? 'youtube' : 'enseignants'}&niveau=toutes&q=${encodeURIComponent(n)}`}>{n}</Link>)}</p>}
            </Card>
          )}
          {(resources.length > 0 || quizzes.length > 0) && (
            <Card title="Documents et exercices">
              <ul className="list">
                {resources.map((r) => (
                  <li key={r.id}>
                    {r.kind === 'correction' ? (
                      <details><summary><strong>{r.title}</strong> <span className="small muted">Correction, à ouvrir après avoir cherché</span></summary><Resource r={r} onOpen={open} /></details>
                    ) : <><strong><Icon name={r.kind === 'exercise' ? 'edit_note' : 'description'} /> {r.title}</strong><Resource r={r} onOpen={open} /></>}
                  </li>
                ))}
                {quizzes.map((q) => <li key={q.id}><Link to={`/quiz/${q.id}`}><Icon name="quiz" /> {q.title}</Link></li>)}
              </ul>
            </Card>
          )}
          {video.transcript && <Card><details><summary><strong>Transcription</strong></summary><p className="video-transcript">{video.transcript}</p></details></Card>}
        </div>
        <aside className="video-side">
          {path && path.videos.length > 0 && (
            <Card title={path.path.title}>
              <ol className="video-list">{path.videos.map((v, i) => <VideoRow key={v.id} video={v} n={i + 1} query={`?parcours=${pathId}`} />)}</ol>
            </Card>
          )}
          {linked.length > 0 && (
            <Card title="Dans vos cours">
              <ul className="list">{linked.map((l) => <li key={l.course!.id}><Link to={`/cours/${l.course!.id}?onglet=videos`}><strong>{l.course!.title}</strong></Link>{l.lesson && <><br /><span className="small muted">Leçon : {l.lesson.title}</span></>}</li>)}</ul>
            </Card>
          )}
          {more.length > 0 && <Card title="Vidéos complémentaires"><ul className="video-list">{more.map((v) => <VideoRow key={v.id} video={v} />)}</ul></Card>}
        </aside>
      </div>
      {linking && <CourseLinksModal video={video} onClose={() => { setLinking(false); void reload(); }} />}
    </>
  );
}

function Resource({ r, onOpen }: { r: VideoResource; onOpen: (r: VideoResource) => void }) {
  return (
    <>
      <RichText text={r.body} />
      {r.file_path && <button type="button" className="link" onClick={() => onOpen(r)}><Icon name="picture_as_pdf" /> Ouvrir le PDF{r.size_bytes ? ` (${fileSize(r.size_bytes)})` : ''}</button>}
    </>
  );
}
