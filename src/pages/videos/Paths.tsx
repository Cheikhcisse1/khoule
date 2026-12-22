import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData, type RefData } from '../../lib/hooks';
import { byCycle, duration, fetchPath, fetchPaths, fetchVideos, seenPct, type Video, type VideoPath } from '../../lib/videos';
import { Badge, Button, Card, ConfirmButton, Empty, ErrorBox, Field, Modal, PageHeader, Progress, RichText, Spinner, useAction } from '../../components/ui';
import { VideoRow } from '../../components/video/VideoCard';

/** Parcours : des vidéos à suivre dans l'ordre. */
export function PathsTab({ refData }: { refData: RefData }) {
  const { profile, student } = useAuth();
  const staff = profile!.role !== 'student';
  const [level, setLevel] = useState(student?.class_id && !staff ? String(student.class_id) : '');
  const [creating, setCreating] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => {
    const [paths, seen] = await Promise.all([fetchPaths(), supabase.from('video_progress').select('video_id').eq('completed', true).limit(1000).then(must)]);
    return { paths, seen: new Set((seen as { video_id: string }[]).map((s) => s.video_id)) };
  }, []);
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const list = data.paths.filter((p) => !level || String(p.class_id) === level);
  return (
    <>
      <div className="toolbar">
        <select value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Classe">
          <option value="">Toutes les classes</option>
          {byCycle(refData.classes).map((g) => <optgroup key={g.cycle} label={g.label}>{g.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</optgroup>)}
        </select>
        {staff && <Button variant="secondary" onClick={() => setCreating(true)}>+ Nouveau parcours</Button>}
      </div>
      {list.length === 0 ? <Card><Empty icon="category" title="Aucun parcours pour le moment">Un parcours réunit plusieurs vidéos à suivre dans l’ordre.</Empty></Card> : (
        <div className="quick-grid">
          {list.map((p) => {
            const done = p.items.filter((i) => data.seen.has(i.video_id)).length;
            return (
              <Link key={p.id} className="quick" to={`/videos/parcours/${p.id}`}>
                <small>{p.subject?.name} · {p.class?.code}</small><strong>{p.title}</strong>
                <small>{p.items.length} vidéo(s){done > 0 && ` · ${done} terminée(s)`}</small>
                {done > 0 && <Progress value={done} max={p.items.length} />}
                {!p.published && <Badge tone="warning">Pas encore publié</Badge>}
              </Link>
            );
          })}
        </div>
      )}
      {creating && <PathEditor refData={refData} onClose={() => setCreating(false)} />}
    </>
  );
}

export function PathPage() {
  const { id = '' } = useParams();
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { data: ref } = useRefData();
  const { busy, run } = useAction();
  const [editing, setEditing] = useState(false);
  const { data, error, loading, reload } = useLoad(async () => ({ found: /^[0-9a-f-]{36}$/i.test(id) ? await fetchPath(id) : null }), [id]);
  if (loading && !data) return <Spinner />;
  if (error) return <ErrorBox error={error} onRetry={reload} />;
  if (!data?.found) return <Card><Empty icon="lock" title="Parcours introuvable ou non accessible"><Link to="/videos?espace=parcours">Voir les parcours</Link></Empty></Card>;
  const { path, videos } = data.found;
  const admin = profile!.role === 'admin';
  const own = admin || path.author_id === profile!.id;
  const done = videos.filter((v) => seenPct(v) === 100).length;
  const next = videos.find((v) => seenPct(v) < 100);
  const total = videos.reduce((n, v) => n + (v.duration_s ?? 0), 0);
  return (
    <div className="narrow-page">
      <p className="small" style={{ margin: 0 }}><Link to="/videos?espace=parcours">← Parcours</Link></p>
      <PageHeader title={path.title} subtitle={`${path.subject?.name} · ${path.class?.code} · ${videos.length} vidéo(s)${total ? ` · ${duration(total)}` : ''}`}
        actions={next && <Link className="btn btn-primary" to={`/videos/${next.id}?parcours=${path.id}`}>{videos.some((v) => seenPct(v) > 0) ? 'Continuer' : 'Commencer'}</Link>} />
      {own && (
        <Card>
          <div className="row">
            <Badge tone={path.published ? 'success' : 'warning'}>{path.published ? 'Publié' : 'Pas encore publié'}</Badge>
            {!path.published && !admin && <span className="small muted">L’administration le publie après relecture.</span>}
            {admin && <Button variant={path.published ? 'ghost' : 'primary'} disabled={busy} onClick={() => void run(async () => {
              must(await supabase.from('video_paths').update({ published: !path.published }).eq('id', path.id)); await reload();
            }, path.published ? 'Parcours dépublié.' : 'Parcours publié.')}>{path.published ? 'Dépublier' : 'Publier'}</Button>}
            <Button variant="ghost" onClick={() => setEditing(true)}>Modifier</Button>
            <ConfirmButton variant="ghost" disabled={busy} message="Supprimer ce parcours ? Les vidéos ne sont pas supprimées." onConfirm={() => void run(async () => {
              must(await supabase.from('video_paths').delete().eq('id', path.id)); navigate('/videos?espace=parcours');
            }, 'Parcours supprimé.')}>Supprimer</ConfirmButton>
          </div>
        </Card>
      )}
      <Card>
        <RichText text={path.description} />
        {done > 0 && <><span className="small muted">{done} vidéo(s) terminée(s) sur {videos.length}</span><Progress value={done} max={videos.length} /></>}
        {videos.length ? <ol className="video-list">{videos.map((v, i) => <VideoRow key={v.id} video={v} n={i + 1} query={`?parcours=${path.id}`} />)}</ol>
          : <Empty icon="movie" title="Aucune vidéo disponible dans ce parcours" />}
      </Card>
      {editing && ref && <PathEditor refData={ref} path={path} videos={videos} onClose={() => { setEditing(false); void reload(); }} />}
    </div>
  );
}

function PathEditor({ refData, path, videos, onClose }: { refData: RefData; path?: VideoPath; videos?: Video[]; onClose: () => void }) {
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const [f, setF] = useState({ title: path?.title ?? '', description: path?.description ?? '', classId: path ? String(path.class_id) : '', subjectId: path ? String(path.subject_id) : '' });
  const [chosen, setChosen] = useState<Video[]>(videos ?? []);
  const [q, setQ] = useState('');
  const { data: found } = useLoad(async () => f.classId && f.subjectId ? fetchVideos({ level: f.classId, subjectId: f.subjectId, q, limit: 30 }) : [], [f.classId, f.subjectId, q]);
  const move = (i: number, d: number) => setChosen((c) => { const n = [...c]; [n[i], n[i + d]] = [n[i + d], n[i]]; return n; });
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const id = must(await supabase.rpc('save_video_path', { p_id: path?.id ?? null, p_title: f.title.trim(), p_description: f.description, p_class: Number(f.classId), p_subject: Number(f.subjectId), p_videos: chosen.map((v) => v.id) })) as string;
      onClose();
      if (!path) navigate(`/videos/parcours/${id}`);
    }, 'Parcours enregistré.');
  };
  const rest = (found ?? []).filter((v) => !chosen.some((c) => c.id === v.id));
  return (
    <Modal open onClose={onClose} title={path ? 'Modifier le parcours' : 'Nouveau parcours'} wide>
      <form className="form" onSubmit={save}>
        <Field label="Titre" required><input value={f.title} minLength={3} maxLength={150} required onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex. : Les fractions pas à pas" /></Field>
        <Field label="Description"><textarea rows={2} maxLength={2000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid-2">
          <Field label="Classe" required><select value={f.classId} required onChange={(e) => setF({ ...f, classId: e.target.value })}><option value="">Choisir…</option>{refData.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
          <Field label="Matière" required><select value={f.subjectId} required onChange={(e) => setF({ ...f, subjectId: e.target.value })}><option value="">Choisir…</option>{refData.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        </div>
        <fieldset className="fieldset"><legend>Vidéos, dans l’ordre ({chosen.length})</legend>
          {chosen.length === 0 && <p className="muted small" style={{ margin: 0 }}>Choisissez au moins une vidéo ci-dessous.</p>}
          <ol className="list">{chosen.map((v, i) => (
            <li key={v.id} className="list-row"><span>{i + 1}. {v.title}</span><span className="row">
              <Button type="button" variant="ghost" disabled={i === 0} aria-label={`Monter : ${v.title}`} onClick={() => move(i, -1)}>↑</Button>
              <Button type="button" variant="ghost" disabled={i === chosen.length - 1} aria-label={`Descendre : ${v.title}`} onClick={() => move(i, 1)}>↓</Button>
              <Button type="button" variant="ghost" aria-label={`Retirer : ${v.title}`} onClick={() => setChosen(chosen.filter((c) => c.id !== v.id))}>Retirer</Button></span></li>
          ))}</ol>
        </fieldset>
        {f.classId && f.subjectId ? (
          <fieldset className="fieldset"><legend>Vidéos publiées de cette classe et de cette matière</legend>
            <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher…" aria-label="Rechercher une vidéo à ajouter" />
            {rest.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Aucune autre vidéo.</p> : <ul className="list">{rest.map((v) => (
              <li key={v.id} className="list-row"><span>{v.title} <span className="small muted">{duration(v.duration_s)}</span></span><Button type="button" variant="secondary" onClick={() => setChosen([...chosen, v])}>Ajouter</Button></li>))}</ul>}
          </fieldset>
        ) : <p className="small muted">Choisissez la classe et la matière pour voir les vidéos disponibles.</p>}
        <div className="modal-actions"><Button type="button" variant="ghost" onClick={onClose}>Annuler</Button><Button type="submit" loading={busy} disabled={!chosen.length}>Enregistrer</Button></div>
      </form>
    </Modal>
  );
}
