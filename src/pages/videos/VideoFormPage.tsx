import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData, type RefData } from '../../lib/hooks';
import { indexSoon } from '../../lib/ai';
import {
  byCycle, checkVideoFile, duration, fetchVideo, inspectVideo, LANGUAGES, loadCategories, MAX_VIDEO_MB, RESOURCE_KIND, toVtt, uploadVideoFile, videoFileLabel,
  type ResourceKind, type Video, type VideoResource, type VideoStatus,
} from '../../lib/videos';
import { FilePicker } from '../../components/Files';
import { Icon } from '../../components/Icon';
import { Button, Card, Empty, ErrorBox, Field, PageHeader, Spinner, useToast } from '../../components/ui';
import { YouTubePlayer } from '../../components/video/Player';
import { YouTubeFinder } from '../../components/video/YouTubeFinder';

type Loaded = NonNullable<Awaited<ReturnType<typeof fetchVideo>>>;
interface Draft { key: string; id?: string; kind: ResourceKind; title: string; body: string; file: File | null; file_path: string | null }

export function VideoFormPage() {
  const { id } = useParams();
  const { profile } = useAuth();
  const { data: ref, error: refError } = useRefData();
  const [params] = useSearchParams();
  const courseId = id ? null : params.get('cours');
  const { data, error, loading, reload } = useLoad(async () => {
    const [video, resources, categories, course] = await Promise.all([
      id ? fetchVideo(id) : null,
      id ? supabase.from('video_resources').select('*').eq('video_id', id).order('created_at').then(must) : [],
      loadCategories(),
      courseId ? supabase.from('courses').select('id,title,class_id,subject_id').eq('id', courseId).maybeSingle().then(must) : null,
    ]);
    return { video, resources: resources as VideoResource[], categories, course: course as { id: string; title: string; class_id: number; subject_id: number } | null };
  }, [id, courseId]);

  if (profile!.role === 'student') return <Card><Empty icon="lock" title="Page réservée aux intervenants"><Link to="/videos">Voir les vidéos</Link></Empty></Card>;
  if (loading) return <Spinner />;
  if (error || refError || !data) return <ErrorBox error={error ?? refError ?? ''} onRetry={reload} />;
  if (!ref) return <Spinner />;
  if (id && (!data.video || (profile!.role !== 'admin' && data.video.author_id !== profile!.id))) {
    return <Card><Empty icon="lock" title="Vous ne pouvez pas modifier cette vidéo"><Link to="/videos">Retour aux cours vidéo</Link></Empty></Card>;
  }
  return <VideoForm key={id ?? 'new'} video={data.video} resources={data.resources} categories={data.categories} refData={ref} course={data.course} />;
}

function VideoForm({ video, resources, categories, refData, course }: {
  video: Loaded | null; resources: VideoResource[]; categories: { id: number; name: string }[]; refData: RefData; course: { id: string; title: string; class_id: number; subject_id: number } | null;
}) {
  const { profile } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const admin = profile!.role === 'admin';
  const [f, setF] = useState({
    title: video?.title ?? '', description: video?.description ?? '', source: video?.source ?? (params.get('source') === 'youtube' ? 'youtube' as const : 'upload' as const),
    youtube_id: video?.youtube_id ?? '', channel: video?.channel ?? '', class_id: String(video?.class_id ?? course?.class_id ?? ''), subject_id: String(video?.subject_id ?? course?.subject_id ?? ''),
    chapter: video?.chapter ?? '', notions: video?.notions.join(', ') ?? '', category_id: String(video?.category_id ?? ''), language: video?.language ?? 'fr',
    visibility: video?.visibility ?? 'all' as Video['visibility'], transcript: video?.transcript ?? '', duration_s: video?.duration_s ?? null as number | null,
  });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, ...patch }));
  const [file, setFile] = useState<File | null>(null);
  const [autoThumb, setAutoThumb] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);
  const [subtitles, setSubtitles] = useState<File | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>(() => resources.map((r) => ({ key: r.id, id: r.id, kind: r.kind, title: r.title, body: r.body ?? '', file: null, file_path: r.file_path })));
  const [safe, setSafe] = useState(false);
  const [step, setStep] = useState<{ label: string; pct: number } | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  // Ce qui est déjà enregistré : après une erreur au milieu, « Enregistrer » reprend là où l'envoi s'est arrêté
  const saved = useRef({ id: video?.id ?? '', file_path: video?.file_path ?? null, thumb_path: video?.thumb_path ?? null, subtitles_path: video?.subtitles_path ?? null, sent: new Map<File, string>() });
  const removed = useRef<{ id: string; file_path: string | null }[]>([]);
  const abort = useRef<AbortController | null>(null);
  const status: VideoStatus = video?.status ?? 'draft';

  useEffect(() => {
    if (!step) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [step]);
  useEffect(() => () => abort.current?.abort(), []);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  useEffect(() => {
    const picked = thumb ?? autoThumb;
    if (!picked) return setThumbUrl(null);
    const url = URL.createObjectURL(picked);
    setThumbUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [thumb, autoThumb]);

  const pickVideo = async (list: File[]) => {
    const picked = list[0] ?? null;
    setError(''); setFile(null); setAutoThumb(null);
    if (!picked) return;
    const bad = checkVideoFile(picked);
    if (bad) return setError(bad);
    setReading(true);
    try {
      const info = await inspectVideo(picked);
      setFile(picked); setAutoThumb(info.thumb);
      setF((x) => ({ ...x, duration_s: info.duration || null, title: x.title || picked.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').slice(0, 150) }));
    } catch (e) { setError((e as Error).message); } finally { setReading(false); }
  };
  const pickThumb = (list: File[]) => {
    const p = list[0] ?? null;
    setError('');
    if (p && !['image/jpeg', 'image/png', 'image/webp'].includes(p.type)) return setError('La miniature doit être une image JPG, PNG ou WebP.');
    if (p && p.size > 2 * 1024 * 1024) return setError('La miniature est trop lourde (maximum 2 Mo).');
    setThumb(p);
  };
  const pickSubtitles = async (list: File[]) => {
    setError('');
    if (!list[0]) return setSubtitles(null);
    try { const r = await toVtt(list[0]); setSubtitles(r.file); setF((x) => ({ ...x, transcript: x.transcript || r.text.slice(0, 200000) })); }
    catch (e) { setError((e as Error).message); }
  };
  const patchDraft = (key: string, p: Partial<Draft>) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, ...p } : x)));
  const hasVideo = f.source === 'youtube' ? !!f.youtube_id : !!(file || saved.current.file_path);

  const upload = async (picked: File, label: string) => {
    const done = saved.current.sent.get(picked);
    if (done) return done;
    setStep({ label, pct: 0 });
    const path = await uploadVideoFile(saved.current.id, picked, { onProgress: (pct) => setStep({ label, pct }), signal: abort.current!.signal });
    saved.current.sent.set(picked, path);
    return path;
  };

  const save = async (target: VideoStatus | null) => {
    setError('');
    if (target && target !== 'draft' && !hasVideo) return setError(f.source === 'youtube' ? 'Choisissez une vidéo YouTube.' : 'Choisissez le fichier de la vidéo.');
    if (target && target !== 'draft' && f.source === 'upload' && file && !safe) return setError('Confirmez que la vidéo respecte la vie privée des élèves.');
    for (const d of drafts) {
      if (!d.title.trim() || (!d.body.trim() && !d.file && !d.file_path)) return setError('Chaque document ou exercice doit avoir un titre, et un texte ou un fichier PDF.');
      if (d.file && (d.file.type !== 'application/pdf' || d.file.size > 20 * 1024 * 1024)) return setError(`« ${d.title} » : le fichier doit être un PDF de 20 Mo au plus.`);
    }
    abort.current = new AbortController();
    setStep({ label: 'Enregistrement…', pct: 0 });
    const s = saved.current;
    const old: (string | null)[] = [];
    try {
      const row = {
        title: f.title.trim(), description: f.description.trim() || null, source: f.source, youtube_id: f.source === 'youtube' ? f.youtube_id || null : null,
        channel: f.source === 'youtube' ? f.channel.trim() || null : null, duration_s: f.duration_s, class_id: Number(f.class_id), subject_id: Number(f.subject_id),
        chapter: f.chapter.trim() || null, notions: [...new Set(f.notions.split(',').map((n) => n.trim()).filter(Boolean))].slice(0, 12),
        category_id: f.category_id ? Number(f.category_id) : null, language: f.language, visibility: f.visibility, transcript: f.transcript.trim() || null,
      };
      if (!s.id) {
        s.id = (must(await supabase.from('videos').insert({ ...row, status: 'draft' }).select('id').single()) as { id: string }).id;
        if (course) must(await supabase.from('video_courses').insert({ video_id: s.id, course_id: course.id, lesson_id: params.get('lecon') || null }));
      }
      // 1. Fichiers de la vidéo
      const next = { file_path: s.file_path, thumb_path: s.thumb_path, subtitles_path: s.subtitles_path };
      if (f.source === 'youtube') { next.file_path = null; next.subtitles_path = null; }
      else {
        if (file) next.file_path = await upload(file, 'Envoi de la vidéo');
        if (subtitles) next.subtitles_path = await upload(subtitles, 'Envoi des sous-titres');
      }
      const image = thumb ?? (f.source === 'upload' && file ? autoThumb : null);
      if (image) next.thumb_path = await upload(image, 'Envoi de la miniature');
      else if (f.source === 'youtube' && video?.source !== 'youtube') next.thumb_path = null;
      // 2. Documents et exercices
      for (const d of removed.current.splice(0)) {
        must(await supabase.from('video_resources').delete().eq('id', d.id));
        if (d.file_path) old.push(d.file_path);
      }
      for (const d of drafts) {
        const before = resources.find((r) => r.id === d.id);
        if (before && !d.file && before.kind === d.kind && before.title === d.title && (before.body ?? '') === d.body) continue;
        const file_path = d.file ? await upload(d.file, `Envoi de « ${d.title} »`) : d.file_path;
        const line = { video_id: s.id, kind: d.kind, title: d.title.trim(), body: d.body.trim() || null, file_path, size_bytes: d.file?.size ?? before?.size_bytes ?? null };
        if (d.id) must(await supabase.from('video_resources').update(line).eq('id', d.id));
        else {
          const made = must(await supabase.from('video_resources').insert(line).select('id').single()) as { id: string };
          patchDraft(d.key, { id: made.id });
          d.id = made.id;   // une nouvelle tentative ne doit pas l'ajouter deux fois
        }
        if (d.file && before?.file_path) old.push(before.file_path);
      }
      // 3. Fiche complète et statut : en dernier, pour ne jamais publier une vidéo sans son fichier
      setStep({ label: 'Enregistrement…', pct: 100 });
      const rows = must(await supabase.from('videos').update({ ...row, ...next, size_bytes: file?.size ?? (f.source === 'youtube' ? null : undefined), ...(target ? { status: target } : {}) }).eq('id', s.id).select('status')) as { status: VideoStatus }[];
      if (!rows.length) throw new Error('Vous ne pouvez pas modifier cette vidéo.');
      for (const k of ['file_path', 'thumb_path', 'subtitles_path'] as const) if (s[k] && s[k] !== next[k]) old.push(s[k]);
      Object.assign(s, next);
      const gone = old.filter((p): p is string => !!p);
      if (gone.length) await supabase.storage.from('videos').remove(gone);   // anciens fichiers remplacés
      indexSoon();
      const now = rows[0].status;
      toast(now === 'pending' ? 'Vidéo envoyée : l’administration va l’examiner.' : now === 'published' ? 'Vidéo publiée.' : now === 'draft' ? 'Brouillon enregistré.' : 'Vidéo enregistrée.');
      navigate(`/videos/${s.id}`);
    } catch (e) {
      setError(`${(e as Error).message}${s.id && !video ? ' Votre brouillon est conservé : vous pouvez réessayer.' : ''}`);
      setStep(null);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const button = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    void save((button?.value || null) as VideoStatus | null);
  };

  const subjects = f.class_id ? refData.subjects.filter((s) => String(s.id) === f.subject_id || refData.classSubjects.some((x) => x.class_id === Number(f.class_id) && x.subject_id === s.id)) : refData.subjects;
  const busy = !!step;
  const preview = { ...(video ?? {}), id: 'apercu', title: f.title || 'Aperçu', youtube_id: f.youtube_id, duration_s: f.duration_s, thumb: `https://i.ytimg.com/vi/${f.youtube_id}/mqdefault.jpg` } as Video;
  const suggestion = [f.chapter || f.title, refData.subjects.find((s) => String(s.id) === f.subject_id)?.name, refData.classes.find((c) => String(c.id) === f.class_id)?.name].filter(Boolean).join(' ');

  return (
    <div className="narrow-page">
      <p className="small" style={{ margin: 0 }}><Link to={video ? `/videos/${video.id}` : '/videos?espace=publications'}>← Retour</Link></p>
      <PageHeader title={video ? 'Modifier la vidéo' : 'Ajouter une vidéo de cours'}
        subtitle={course ? `Pour le cours « ${course.title} »` : admin ? undefined : 'L’administration examine chaque vidéo avant sa publication.'} />
      {video && !admin && ['approved', 'published'].includes(status) && (
        <div className="alert alert-info">Si vous changez le titre, la description, la vidéo ou les documents, l’administration devra l’examiner de nouveau.</div>
      )}
      <form className="form" onSubmit={submit}>
        <Card title="La vidéo">
          <div className="form">
            <div className="segmented" role="group" aria-label="Origine de la vidéo">
              <button type="button" className={f.source === 'upload' ? 'on' : ''} aria-pressed={f.source === 'upload'} onClick={() => set({ source: 'upload' })}>Envoyer un fichier</button>
              <button type="button" className={f.source === 'youtube' ? 'on' : ''} aria-pressed={f.source === 'youtube'} onClick={() => set({ source: 'youtube' })}>Vidéo YouTube</button>
            </div>
            {f.source === 'youtube' ? (
              <>
                <YouTubeFinder value={f.youtube_id} suggestion={suggestion} onPick={(v) => set({
                  youtube_id: v.id, channel: v.channel ?? f.channel, duration_s: v.duration_s ?? null, title: f.title || (v.title ?? '').slice(0, 150),
                })} />
                {f.youtube_id && (
                  <>
                    <YouTubePlayer key={f.youtube_id} video={preview} start={0} track={false}
                      onUnavailable={(m) => setError(m)} onLength={(s) => setF((x) => (x.duration_s ? x : { ...x, duration_s: s }))} />
                    <Field label="Chaîne YouTube"><input value={f.channel} maxLength={150} onChange={(e) => set({ channel: e.target.value })} /></Field>
                  </>
                )}
              </>
            ) : (
              <>
                {video?.file_path && !file && <p className="small muted" style={{ margin: 0 }}>Fichier actuel : {videoFileLabel(video.file_path)}. Choisissez-en un autre pour le remplacer.</p>}
                <FilePicker multiple={false} accept="video/mp4,video/webm" files={file ? [file] : []} onChange={(l) => void pickVideo(l)} hint={`MP4 ou WebM, ${MAX_VIDEO_MB} Mo au plus`} />
                {reading && <p className="small muted" role="status">Lecture du fichier…</p>}
                {file && f.duration_s ? <p className="small muted" style={{ margin: 0 }}>Durée : {duration(f.duration_s)}</p> : null}
                <p className="small muted" style={{ margin: 0 }}>Pour une vidéo longue, mettez-la sur YouTube en « non répertoriée » puis choisissez « Vidéo YouTube » : c’est gratuit et la qualité s’adapte à la connexion des élèves.</p>
                <label className="check"><input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} /><span>Aucun élève n’est reconnaissable (visage, voix, nom) et j’ai le droit de publier cette vidéo.</span></label>
              </>
            )}
          </div>
        </Card>

        <Card title="Présentation">
          <div className="form">
            <Field label="Titre" required><input value={f.title} minLength={3} maxLength={150} required onChange={(e) => set({ title: e.target.value })} placeholder="Ex. : Additionner deux fractions" /></Field>
            <Field label="Description" hint="Ce que l’élève va apprendre."><textarea rows={4} maxLength={5000} value={f.description} onChange={(e) => set({ description: e.target.value })} /></Field>
            <div className="grid-2">
              <Field label="Classe" required>
                <select value={f.class_id} required onChange={(e) => set({ class_id: e.target.value })}>
                  <option value="">Choisir…</option>
                  {byCycle(refData.classes).map((g) => <optgroup key={g.cycle} label={g.label}>{g.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
                </select>
              </Field>
              <Field label="Matière" required><select value={f.subject_id} required onChange={(e) => set({ subject_id: e.target.value })}><option value="">Choisir…</option>{subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
              <Field label="Chapitre"><input value={f.chapter} maxLength={120} onChange={(e) => set({ chapter: e.target.value })} placeholder="Ex. : Les fractions" /></Field>
              <Field label="Catégorie"><select value={f.category_id} onChange={(e) => set({ category_id: e.target.value })}><option value="">Sans catégorie</option>{categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
              <Field label="Notions" hint="Séparées par des virgules, 12 au plus."><input value={f.notions} onChange={(e) => set({ notions: e.target.value })} placeholder="dénominateur commun, simplification" /></Field>
              <Field label="Langue"><select value={f.language} onChange={(e) => set({ language: e.target.value })}>{Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            </div>
            <Field label="Qui peut la voir ?"><select value={f.visibility} onChange={(e) => set({ visibility: e.target.value as Video['visibility'] })}>
              <option value="all">Tous les élèves inscrits sur le site</option><option value="courses">Seulement les élèves des cours où je l’ajoute</option></select></Field>
            <div>
              <strong className="small">Miniature</strong>
              {(thumbUrl || (video?.thumb && !file)) && <img src={thumbUrl ?? video!.thumb!} alt="Miniature actuelle" referrerPolicy="no-referrer" style={{ display: 'block', width: 200, maxWidth: '100%', borderRadius: 8, margin: '.4rem 0' }} />}
              <FilePicker multiple={false} accept="image/jpeg,image/png,image/webp" files={thumb ? [thumb] : []} onChange={pickThumb} hint={f.source === 'youtube' ? 'Facultatif : sinon, l’image de YouTube est utilisée' : 'Facultatif : sinon, une image est tirée de la vidéo'} />
            </div>
          </div>
        </Card>

        <Card title="Documents et exercices" actions={<Button type="button" variant="secondary" onClick={() => setDrafts([...drafts, { key: crypto.randomUUID(), kind: drafts.length ? 'exercise' : 'document', title: '', body: '', file: null, file_path: null }])}>+ Ajouter</Button>}>
          <div className="form">
            {drafts.length === 0 && <p className="muted small" style={{ margin: 0 }}>Facultatif : un résumé en PDF, des exercices, leur correction.</p>}
            {drafts.map((d, i) => (
              <div key={d.key} className="resource-edit">
                <div className="grid-2">
                  <Field label="Type"><select value={d.kind} onChange={(e) => patchDraft(d.key, { kind: e.target.value as ResourceKind })}>{Object.entries(RESOURCE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                  <Field label="Titre" required><input value={d.title} maxLength={150} required onChange={(e) => patchDraft(d.key, { title: e.target.value })} /></Field>
                </div>
                <Field label="Texte"><textarea rows={3} maxLength={10000} value={d.body} onChange={(e) => patchDraft(d.key, { body: e.target.value })} placeholder={d.kind === 'exercise' ? 'Énoncé de l’exercice' : ''} /></Field>
                {d.file_path && !d.file && <span className="small muted"><Icon name="picture_as_pdf" /> {videoFileLabel(d.file_path)}</span>}
                <FilePicker multiple={false} accept="application/pdf" files={d.file ? [d.file] : []} onChange={(l) => patchDraft(d.key, { file: l[0] ?? null })} hint="PDF, 20 Mo au plus" />
                <div><Button type="button" variant="ghost" aria-label={`Retirer l’élément ${i + 1}`} onClick={() => { if (d.id) removed.current.push({ id: d.id, file_path: d.file_path }); setDrafts(drafts.filter((x) => x.key !== d.key)); }}><Icon name="delete" /> Retirer</Button></div>
              </div>
            ))}
          </div>
        </Card>

        <Card title="Sous-titres et transcription">
          <div className="form">
            {f.source === 'upload' && (
              <div>
                <strong className="small">Sous-titres</strong>
                {video?.subtitles_path && !subtitles && <p className="small muted" style={{ margin: '.2rem 0' }}>Des sous-titres sont déjà enregistrés.</p>}
                <FilePicker multiple={false} accept=".vtt,.srt,text/vtt" files={subtitles ? [subtitles] : []} onChange={(l) => void pickSubtitles(l)} hint="Fichier .vtt ou .srt, facultatif" />
              </div>
            )}
            <Field label="Transcription" hint="Facultatif. L’élève peut la lire sans Internet rapide, et l’assistant s’en sert pour répondre aux questions sur la vidéo.">
              <textarea rows={5} maxLength={200000} value={f.transcript} onChange={(e) => set({ transcript: e.target.value })} /></Field>
          </div>
        </Card>

        {error && <div className="alert alert-error" role="alert">{error}</div>}
        {step && (
          <div className="upload-line" role="status">
            <span className="small">{step.label}{step.pct > 0 && step.pct < 100 ? ` : ${step.pct} %` : ''}</span>
            <progress max={100} value={step.pct} style={{ width: '100%' }} aria-label={step.label} />
            <div><Button type="button" variant="ghost" onClick={() => abort.current?.abort()}>Annuler l’envoi</Button></div>
          </div>
        )}
        <div className="modal-actions">
          {['draft', 'rejected', 'pending', 'archived'].includes(status)
            ? <>
                <Button type="submit" value={video && admin ? '' : 'draft'} variant="secondary" disabled={busy || reading}>{video && (admin || status !== 'draft') ? (admin ? 'Enregistrer' : 'Enregistrer en brouillon') : 'Enregistrer le brouillon'}</Button>
                {status !== 'archived' && <Button type="submit" value={admin ? 'published' : 'pending'} disabled={busy || reading}>{admin ? 'Publier' : 'Envoyer pour validation'}</Button>}
              </>
            : <Button type="submit" value="" disabled={busy || reading}>Enregistrer</Button>}
        </div>
      </form>
    </div>
  );
}
