import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData, type RefData } from '../../lib/hooks';
import { byCycle, fetchRecommended, fetchResume, fetchVideos, loadCategories, PAGE, type Video } from '../../lib/videos';
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner, Tabs, type TabItem } from '../../components/ui';
import { VideoCard } from '../../components/video/VideoCard';
import { MyVideos, ReviewQueue } from './Publications';
import { PathsTab } from './Paths';
import { MyTracking } from './Tracking';

const SPACES = ['decouvrir', 'enseignants', 'youtube', 'parcours', 'suivi', 'publications', 'validation'] as const;
type Space = typeof SPACES[number];

/** Rubrique « Cours vidéo ». L'espace et les filtres sont dans l'adresse : on les retrouve avec « Précédent » et on peut les partager. */
export function VideosPage() {
  const { profile, student } = useAuth();
  const { data: ref } = useRefData();
  const [params, setParams] = useSearchParams();
  const role = profile!.role;
  const staff = role !== 'student';
  const space = SPACES.find((s) => s === params.get('espace')) ?? 'decouvrir';
  const allowed: Space = (space === 'publications' && !staff) || (space === 'validation' && role !== 'admin') ? 'decouvrir' : space;
  const { data: waiting } = useLoad(async () => role !== 'admin' ? 0
    : (await supabase.from('videos').select('id', { count: 'exact', head: true }).eq('status', 'pending')).count ?? 0, [role, allowed]);

  const tabs: TabItem<Space>[] = [
    { id: 'decouvrir', label: 'Découvrir', icon: 'explore' },
    { id: 'enseignants', label: 'Vidéos des enseignants', icon: 'co_present' },
    { id: 'youtube', label: 'Vidéos YouTube', icon: 'movie' },
    { id: 'parcours', label: 'Parcours', icon: 'category' },
    { id: 'suivi', label: 'Mon suivi', icon: 'insights' },
    ...(staff ? [{ id: 'publications' as const, label: 'Mes publications', icon: 'edit_note' as const }] : []),
    ...(role === 'admin' ? [{ id: 'validation' as const, label: 'À valider', icon: 'fact_check' as const, count: waiting ?? 0 }] : []),
  ];

  return (
    <>
      <PageHeader title="Cours vidéo"
        subtitle={staff ? 'Des leçons en vidéo, vérifiées par l’administration avant d’être publiées.' : 'Regarde une leçon, reprends où tu t’es arrêté, puis entraîne-toi.'}
        actions={staff && <Link to="/videos/nouvelle" className="btn btn-primary">+ Ajouter une vidéo de cours</Link>} />
      <Tabs tabs={tabs} value={allowed} onChange={(t) => setParams(t === 'decouvrir' ? {} : { espace: t })} />
      {!ref ? <Spinner />
        : allowed === 'decouvrir' ? <Discover defaultClass={role === 'student' ? student?.class_id ?? null : null} onSpace={(s) => setParams({ espace: s })} />
        : allowed === 'enseignants' || allowed === 'youtube' ? <Library key={allowed} source={allowed === 'youtube' ? 'youtube' : 'upload'} refData={ref} staff={staff} />
        : allowed === 'parcours' ? <PathsTab refData={ref} />
        : allowed === 'suivi' ? <MyTracking />
        : allowed === 'publications' ? <MyVideos />
        : <ReviewQueue />}
    </>
  );
}

function Shelf({ title, children }: { title: string; children: React.ReactNode }) {
  return <section><h2 className="video-group">{title}</h2><div className="video-grid">{children}</div></section>;
}

function Discover({ defaultClass, onSpace }: { defaultClass: number | null; onSpace: (s: Space) => void }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [resume, recommended, recent] = await Promise.all([
      fetchResume(4), fetchRecommended(8), fetchVideos({ level: defaultClass ? String(defaultClass) : undefined, limit: 8 }),
    ]);
    // Une même vidéo n'apparaît que dans la première liste qui la contient
    const shown = new Set([...resume, ...recommended.map((r) => r.video)].map((v) => v.id));
    return { resume, recommended, recent: recent.filter((v) => !shown.has(v.id)) };
  }, [defaultClass]);
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const { resume, recommended, recent } = data;
  if (!resume.length && !recommended.length && !recent.length) {
    return <Card><Empty icon="movie" title="Aucune vidéo pour le moment">
      {defaultClass ? 'Les vidéos de ta classe apparaîtront ici dès leur publication.' : 'Les vidéos publiées apparaîtront ici.'}</Empty></Card>;
  }
  return (
    <>
      {resume.length > 0 && <Shelf title="Reprendre la lecture">{resume.map((v) => <VideoCard key={v.id} video={v} />)}</Shelf>}
      {recommended.length > 0 && <Shelf title="Recommandées">{recommended.map((r) => <VideoCard key={r.video.id} video={r.video} note={r.reason} />)}</Shelf>}
      {recent.length > 0 && <Shelf title="Publiées récemment">{recent.map((v) => <VideoCard key={v.id} video={v} />)}</Shelf>}
      <p className="row" style={{ marginTop: '1.25rem' }}>
        <Button variant="secondary" onClick={() => onSpace('enseignants')}>Toutes les vidéos des enseignants</Button>
        <Button variant="secondary" onClick={() => onSpace('youtube')}>Toutes les vidéos YouTube</Button>
      </p>
    </>
  );
}

/** Liste filtrée par la base, 24 vidéos à la fois. */
function Library({ source, refData, staff }: { source: 'upload' | 'youtube'; refData: RefData; staff: boolean }) {
  const { profile, student } = useAuth();
  const [params, setParams] = useSearchParams();
  const get = (k: string) => params.get(k) ?? '';
  // La classe de l'élève est choisie d'office ; « toutes » dans l'adresse veut dire qu'il a retiré ce filtre
  const level = get('niveau') === 'toutes' ? '' : get('niveau') || (profile!.role === 'student' && student?.class_id ? String(student.class_id) : '');
  const f = { level, subjectId: get('matiere'), chapter: get('chapitre'), categoryId: get('categorie'), q: get('q') };
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const [q, setQ] = useState(f.q);
  useEffect(() => { if (q === f.q) return; const t = setTimeout(() => set({ q: q.trim() }), 350); return () => clearTimeout(t); });

  const [more, setMore] = useState<Video[]>([]);
  const [loadingMore, setLoadingMore] = useState(false);
  const key = JSON.stringify(f);
  const { data, error, loading, reload } = useLoad(async () => {
    setMore([]);
    const [videos, categories, chapters] = await Promise.all([
      fetchVideos({ ...f, source }, refData.classes), loadCategories(),
      // Les chapitres dépendent de la matière : la liste entière ne servirait à rien
      f.subjectId ? supabase.from('videos').select('chapter, class_id').eq('status', 'published').eq('source', source).eq('subject_id', Number(f.subjectId))
        .not('chapter', 'is', null).limit(1000).then(must) : [],
    ]);
    return { videos, categories, chapters: chapters as { chapter: string; class_id: number }[] };
  }, [key]);
  const videos = [...(data?.videos ?? []), ...more];
  const chapters = useMemo(() => {
    const ids = level.startsWith('cycle:') ? refData.classes.filter((c) => c.cycle === level.slice(6)).map((c) => c.id) : level ? [Number(level)] : null;
    return [...new Set((data?.chapters ?? []).filter((c) => !ids || ids.includes(c.class_id)).map((c) => c.chapter))].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [data, level, refData]);
  const next = async () => {
    setLoadingMore(true);
    try { const rows = await fetchVideos({ ...f, source, from: videos.length }, refData.classes); setMore((m) => [...m, ...rows]); }
    finally { setLoadingMore(false); }
  };
  const filtered = !!(f.q || f.subjectId || f.chapter || f.categoryId || level);

  return (
    <>
      <div className="toolbar" role="search">
        <input type="search" placeholder="Titre, chapitre, notion…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher une vidéo" />
        <select value={level} onChange={(e) => set({ niveau: e.target.value || 'toutes', chapitre: '' })} aria-label="Niveau ou classe">
          <option value="">Tous les niveaux</option>
          {byCycle(refData.classes).map((g) => (
            <optgroup key={g.cycle} label={g.label}>
              <option value={`cycle:${g.cycle}`}>{g.label} : toutes les classes</option>
              {g.classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </optgroup>
          ))}
        </select>
        <select value={f.subjectId} onChange={(e) => set({ matiere: e.target.value, chapitre: '' })} aria-label="Matière">
          <option value="">Toutes les matières</option>
          {refData.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {f.subjectId && (chapters.length > 0 || f.chapter) && (
          <select value={f.chapter} onChange={(e) => set({ chapitre: e.target.value })} aria-label="Chapitre">
            <option value="">Tous les chapitres</option>
            {[...new Set([...chapters, ...(f.chapter ? [f.chapter] : [])])].map((c) => <option key={c}>{c}</option>)}
          </select>
        )}
        <select value={f.categoryId} onChange={(e) => set({ categorie: e.target.value })} aria-label="Catégorie">
          <option value="">Toutes les catégories</option>
          {(data?.categories ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {error ? <ErrorBox error={error} onRetry={reload} /> : loading && !data ? <Spinner /> : videos.length === 0 ? (
        <Card><Empty icon="movie" title={filtered ? 'Aucune vidéo ne correspond' : 'Aucune vidéo pour le moment'}>
          {filtered ? <Button variant="secondary" onClick={() => { setQ(''); setParams({ espace: source === 'youtube' ? 'youtube' : 'enseignants', niveau: 'toutes' }, { replace: true }); }}>Retirer tous les filtres</Button>
            : staff ? <Link to={`/videos/nouvelle${source === 'youtube' ? '?source=youtube' : ''}`}>Ajouter la première vidéo</Link> : 'Les intervenants y publieront leurs leçons.'}
        </Empty></Card>
      ) : (
        <div aria-busy={loading}>
          <div className="video-grid">{videos.map((v) => <VideoCard key={v.id} video={v} />)}</div>
          {videos.length % PAGE === 0 && (more.length === 0 || more.length % PAGE === 0) && (
            <p className="center" style={{ marginTop: '1rem' }}><Button variant="secondary" loading={loadingMore} onClick={() => void next()}>Voir plus de vidéos</Button></p>
          )}
        </div>
      )}
    </>
  );
}
