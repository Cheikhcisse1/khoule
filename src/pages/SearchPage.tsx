import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { must, supabase } from '../lib/supabase';
import { useLoad } from '../lib/hooks';
import { fetchCourses } from '../lib/queries';
import { useAuth } from '../auth/AuthProvider';
import { searchPeople, type AdminHit } from '../lib/crm';
import { Button, Card, Empty, ErrorBox, PageHeader, Spinner } from '../components/ui';
import { CourseCard } from '../components/CourseBits';

interface Hit { kind: 'course' | 'subject' | 'instructor'; id: string; title: string; subtitle: string }

export function SearchPage() {
  const admin = useAuth().profile?.role === 'admin';
  const [params, setParams] = useSearchParams();
  const q = params.get('q') ?? '';
  const subjectId = params.get('matiere');
  const [input, setInput] = useState(q);

  const { data, error, loading, reload } = useLoad(async () => {
    if (subjectId) {
      const courses = (await fetchCourses()).filter((c) => String(c.subject_id) === subjectId && c.status === 'published');
      return { hits: [] as Hit[], courses, people: [] as AdminHit[] };
    }
    if (q.trim().length < 2) return { hits: [] as Hit[], courses: [], people: [] as AdminHit[] };
    // L'administration cherche aussi les personnes et les établissements ; la recherche commune ne renvoie jamais d'élève
    const [hits, people] = await Promise.all([
      supabase.rpc('search_catalog', { q }).then((r) => must(r) as Hit[]), admin ? searchPeople(q) : Promise.resolve([] as AdminHit[])]);
    const ids = hits.filter((h) => h.kind === 'course').map((h) => h.id);
    const courses = ids.length ? await fetchCourses({ ids }) : [];
    return { hits, courses, people };
  }, [q, subjectId, admin]);

  const submit = (e: FormEvent) => { e.preventDefault(); setParams({ q: input }); };
  const subjects = data?.hits.filter((h) => h.kind === 'subject') ?? [];
  const people = data?.people.filter((h) => h.kind === 'person') ?? [];
  const schools = data?.people.filter((h) => h.kind === 'school') ?? [];
  // Pour l'administration, les intervenants sont déjà dans les personnes
  const instructors = admin ? [] : data?.hits.filter((h) => h.kind === 'instructor') ?? [];

  return (
    <>
      <PageHeader title="Recherche" />
      <form className="search-big" onSubmit={submit}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder={admin ? 'Personne, cours, établissement…' : 'Cours, matière, intervenant…'} autoFocus aria-label="Recherche" />
        <Button type="submit">Rechercher</Button>
      </form>
      {loading ? <Spinner /> : error ? <ErrorBox error={error} onRetry={reload} /> : (
        <>
          {subjects.length > 0 && (
            <Card title="Matières">
              <div className="chips">{subjects.map((s) => (
                <button key={s.id} className="chip" onClick={() => setParams({ matiere: s.id })}>{s.title}</button>
              ))}</div>
            </Card>
          )}
          {people.length > 0 && (
            <Card title="Personnes">
              <ul className="list">{people.map((p) => (
                <li key={p.id} className="list-row"><Link to={`/admin/personnes/${p.id}`}><strong>{p.title}</strong></Link><span className="muted small">{p.subtitle}</span></li>
              ))}</ul>
            </Card>
          )}
          {schools.length > 0 && (
            <Card title="Établissements">
              <ul className="list">{schools.map((s) => (
                <li key={s.id} className="list-row"><Link to={`/admin/personnes?ecole=${s.id}`}><strong>{s.title}</strong></Link><span className="muted small">{s.subtitle}</span></li>
              ))}</ul>
            </Card>
          )}
          {instructors.length > 0 && (
            <Card title="Intervenants">
              <ul className="list">{instructors.map((i) => (
                <li key={i.id} className="list-row"><Link to={`/intervenants/${i.id}`}><strong>{i.title}</strong></Link><span className="muted small">{i.subtitle}</span></li>
              ))}</ul>
            </Card>
          )}
          {data && data.courses.length > 0 && (
            <>
              <h2 className="section-title">Cours</h2>
              <div className="course-grid">{data.courses.map((c) => <CourseCard key={c.id} course={c} />)}</div>
            </>
          )}
          {data && !data.courses.length && !subjects.length && !instructors.length && !people.length && !schools.length && (q || subjectId) && (
            <Card><Empty icon="search" title="Aucun résultat">Essayez un autre mot-clé (ex. : « fractions », « Anglais », un nom d’intervenant).</Empty></Card>
          )}
        </>
      )}
    </>
  );
}
