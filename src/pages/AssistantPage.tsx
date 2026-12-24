import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { useLoad } from '../lib/hooks';
import { askAi, sourceLink, SOURCE_KIND, type AiMode, type AiSource } from '../lib/ai';
import { Button, Card, ConfirmButton, Empty, ErrorBox, PageHeader, Spinner, useAction } from '../components/ui';
import { AiText } from '../components/AiText';

interface Line { id: string | number; role: 'user' | 'assistant'; content: string; sources?: AiSource[] | null }

/** Sources citées sous une réponse, avec un lien vers le cours ou la bibliothèque. */
function Sources({ list }: { list: AiSource[] }) {
  return (
    <ol className="ai-sources" aria-label="Sources citées">
      {list.map((s) => {
        const to = sourceLink(s);
        const label = `${s.title}${s.page ? `, page ${s.page}` : ''}`;
        return (
          <li key={s.n} value={s.n}>
            <span className="muted">{SOURCE_KIND[s.kind] ?? 'Document'} · </span>
            {to ? <Link to={to}>{label}</Link> : label}
          </li>
        );
      })}
    </ol>
  );
}

const HISTORY = 200;   // derniers messages affichés à l'ouverture d'une conversation

const SUGGESTIONS: Record<AiMode, string[]> = {
  tutor: [
    'Je ne comprends pas la consigne, peux-tu me l’expliquer ?',
    'Peux-tu me donner un indice pour commencer ?',
    'Voici ce que j’ai trouvé, est-ce que ma démarche est bonne ?',
    'Peux-tu me réexpliquer cette leçon avec un exemple ?',
  ],
  instructor: [
    'Propose-moi une séance de 1 h sur ce chapitre, avec une activité de départ.',
    'Crée 5 exercices progressifs avec leur corrigé et un barème sur 20.',
    'Explique cette notion autrement pour un élève en difficulté.',
    'Rédige une réponse claire à cette question d’élève :',
  ],
};

/** « Coup de pouce » (élève) ou assistant pédagogique (intervenant), avec ou sans contexte de cours / devoir. */
export function AssistantPage() {
  const { profile } = useAuth();
  const uid = profile!.id;
  const mode: AiMode = profile!.role === 'student' ? 'tutor' : 'instructor';
  const [params] = useSearchParams();
  const courseId = params.get('cours') ?? undefined;
  const assignmentId = params.get('devoir') ?? undefined;
  const doc = params.get('doc') ?? undefined;   // « Interroger ce document » : lesson:<id>, material:<id>, library:<id>
  const [strict, setStrict] = useState(false);

  const { data, error, loading, reload } = useLoad(async () => {
    let title = '';
    let instructorId: string | null = null;
    let courseLink: string | null = null;
    let thread = assignmentId ? `assignment:${assignmentId}` : courseId ? `course:${courseId}` : 'general';
    let docState: string | null = null;
    if (doc) {
      const [kind, ref] = doc.split(':');
      const d = must(await supabase.from('doc_sources').select('id,title,status').eq('kind', kind).eq('ref_id', ref).maybeSingle()) as
        { id: string; title: string; status: string } | null;
      title = d ? `Document « ${d.title} »` : 'Document introuvable';
      thread = d ? `doc:${d.id}` : 'general';
      docState = d?.status ?? 'missing';
    } else if (assignmentId) {
      const a = must(await supabase.from('assignments')
        .select('exercise:exercises(title), course:courses(id,title,instructor_id)').eq('id', assignmentId).maybeSingle()) as unknown as
        { exercise: { title: string } | null; course: { id: string; title: string; instructor_id: string } | null } | null;
      title = a ? `Devoir « ${a.exercise?.title ?? ''} » · ${a.course?.title ?? ''}` : '';
      instructorId = a?.course?.instructor_id ?? null;
      courseLink = a?.course ? `/cours/${a.course.id}` : null;
    } else if (courseId) {
      const c = must(await supabase.from('courses').select('id,title,instructor_id').eq('id', courseId).maybeSingle()) as
        { id: string; title: string; instructor_id: string } | null;
      title = c ? `Cours « ${c.title} »` : '';
      instructorId = c?.instructor_id ?? null;
      courseLink = c ? `/cours/${c.id}` : null;
    }
    const hist = must(await supabase.from('ai_messages').select('id,role,content,sources')
      .eq('user_id', uid).eq('mode', mode).eq('thread', thread).order('id', { ascending: false }).limit(HISTORY)) as Line[];
    hist.reverse();   // les derniers échanges, dans l'ordre de lecture
    return { title, instructorId, courseLink, hist, thread, docState };
  }, [uid, mode, courseId, assignmentId, doc]);

  const [lines, setLines] = useState<Line[]>([]);
  const [text, setText] = useState('');
  const [remaining, setRemaining] = useState<number | null>(null);
  const { busy, run } = useAction();
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => { if (data) setLines(data.hist); }, [data]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [lines, busy]);

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? 'Erreur'} onRetry={reload} />;

  const send = (e?: FormEvent, preset?: string) => {
    e?.preventDefault();
    const q = (preset ?? text).trim();
    if (!q || busy) return;
    setText('');
    setLines((l) => [...l, { id: `u${Date.now()}`, role: 'user', content: q }]);
    void run(async () => {
      try {
        const r = await askAi(mode, q, doc ? { doc } : { courseId, assignmentId, strict });
        setLines((l) => [...l, { id: `a${Date.now()}`, role: 'assistant', content: r.answer, sources: r.sources }]);
        if (r.remaining !== null) setRemaining(r.remaining);
      } catch (err) {
        setLines((l) => l.slice(0, -1));
        setText(q);
        throw err;
      }
    });
  };

  const clear = async () => {
    must(await supabase.from('ai_messages').delete().eq('user_id', uid).eq('mode', mode).eq('thread', data.thread));
    setLines([]);
  };

  const tutor = mode === 'tutor';
  const docNote = data.docState && data.docState !== 'indexed' ? ({
    missing: 'Ce document est introuvable ou ne vous est pas accessible.',
    pending: 'Ce document est en cours de préparation pour l’assistant : revenez dans quelques minutes.',
    indexing: 'Ce document est en cours de préparation pour l’assistant : revenez dans quelques minutes.',
    skipped: 'L’assistant ne peut pas lire ce document (seuls les leçons, les PDF et les PowerPoint .pptx contenant du texte sont lus ; un PDF scanné n’a pas de texte).',
    error: 'La lecture de ce document a échoué. Prévenez l’intervenant qui l’a déposé.',
  } as Record<string, string>)[data.docState] : null;
  const suggestions = doc
    ? ['Résume ce document en quelques points.', 'Quelles sont les notions importantes à retenir ?', 'Pose-moi 3 questions pour vérifier que j’ai compris.']
    : SUGGESTIONS[mode];
  return (
    <>
      <PageHeader
        title={tutor ? 'Coup de pouce' : 'Assistant pédagogique'}
        subtitle={data.title || (tutor
          ? 'Bloqué sur un exercice ou une leçon ? L’assistant t’aide à avancer, étape par étape, sans faire le travail à ta place.'
          : 'Préparer une séance, créer des exercices corrigés, expliquer une notion autrement.')}
        actions={<div className="row">
          {data.courseLink && <Link className="btn btn-ghost" to={data.courseLink}>← Retour au cours</Link>}
          {tutor && data.instructorId && <Link className="btn btn-secondary" to={`/messages?avec=${data.instructorId}`}>Demander à mon intervenant</Link>}
        </div>}
      />

      <section className="chat">
        <div className="chat-scroll">
          {lines.length === 0 && (
            <Empty icon="lightbulb" title={tutor ? 'Pose ta question' : 'Que voulez-vous préparer ?'}>
              <div className="ai-suggest">
                {suggestions.map((s) => <button key={s} type="button" className="chip" onClick={() => tutor || !s.endsWith(':') ? send(undefined, s) : setText(s + ' ')}>{s}</button>)}
              </div>
            </Empty>
          )}
          {lines.map((m) => (
            <div key={m.id} className={`bubble-row ${m.role === 'user' ? 'mine' : ''}`}>
              <div className={`bubble ${m.role === 'assistant' ? 'ai' : ''}`}>
                {m.role === 'assistant' ? <AiText text={m.content} /> : <p>{m.content}</p>}
                {m.role === 'assistant' && !!m.sources?.length && <Sources list={m.sources} />}
              </div>
            </div>
          ))}
          {busy && <div className="bubble-row"><div className="bubble ai"><p className="muted">L’assistant réfléchit…</p></div></div>}
          <div ref={bottom} />
        </div>
        {docNote && <p className="alert alert-info ai-docnote" role="status">{docNote}</p>}
        {!doc && (
          <label className="check small ai-strict">
            <input type="checkbox" checked={strict} onChange={(e) => setStrict(e.target.checked)} />
            Uniquement d’après les cours et documents de la plateforme
          </label>
        )}
        <form className="chat-input" onSubmit={send}>
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={2000} aria-label="Votre question"
            placeholder={tutor ? 'Écris ta question ou ce que tu as déjà essayé…' : 'Votre demande…'}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) send(e); }} />
          <Button type="submit" loading={busy} disabled={!text.trim() || !!docNote}>Envoyer</Button>
        </form>
      </section>

      <Card>
        <p className="small muted" style={{ margin: 0 }}>
          {tutor
            ? 'L’assistant est une intelligence artificielle : il peut se tromper. Il t’aide à comprendre mais ne fait pas tes devoirs. Ne lui donne jamais ton nom, ton numéro ou ton adresse (ton nom et les numéros de téléphone sont masqués automatiquement s’ils t’échappent). Tes questions sont traitées par un service d’IA externe et gardées 90 jours, visibles par toi et par l’administration. '
            : 'Réponses générées par IA (Groq, gratuit) : vérifiez-les avant de les utiliser avec vos élèves. N’y saisissez pas de données personnelles d’élèves. '}
          <Link to="/confidentialite">En savoir plus</Link>.
          {remaining !== null && ` Questions restantes aujourd’hui : ${remaining}.`}
        </p>
        {lines.length > 0 && <div className="row" style={{ marginTop: '.6rem' }}>
          <ConfirmButton variant="ghost" message="Effacer cette conversation ?" onConfirm={() => void run(clear, 'Conversation effacée')}>Effacer la conversation</ConfirmButton>
        </div>}
      </Card>
    </>
  );
}
