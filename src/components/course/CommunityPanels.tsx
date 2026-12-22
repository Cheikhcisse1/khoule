import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData } from '../../lib/hooks';
import { COURSE_FORMAT, COURSE_STATUS, DAYS, formatDateTime, fromLocalInput, fullName, timeAgo, toLocalInput } from '../../lib/format';
import type { Course, CourseSession, Message, Question, Schedule } from '../../lib/types';
import { Avatar, Badge, Button, ConfirmButton, Empty, ErrorBox, Field, Modal, Progress, Spinner, useAction } from '../ui';
import { ScheduleLine, SessionItem } from '../CourseBits';
import type { PanelProps } from './ContentPanels';
import {
  WEEK_ORDER, availabilitySummary, fetchAvailabilities, fitsAvailability, type Availability,
} from '../Availability';
import { endLiveSession, isLive, jitsiRoom } from '../LiveNow';
import { ReportButton } from '../Report';
import { pctOn20 } from '../../lib/quiz';

// ---------------------------------------------------------------------------
// Séances et créneaux (toute la semaine, selon les disponibilités)
// ---------------------------------------------------------------------------
const DAKAR_OFFSET = 'Z'; // Africa/Dakar = UTC+0 toute l'année

export function SessionsPanel({ course, manage }: PanelProps) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [sessions, schedules, availabilities] = await Promise.all([
      supabase.from('course_sessions').select('*').eq('course_id', course.id).order('starts_at').then(must),
      supabase.from('schedules').select('*').eq('course_id', course.id).order('day_of_week').then(must),
      manage ? fetchAvailabilities(course.instructor_id) : Promise.resolve([] as Availability[]),
    ]);
    return { sessions: sessions as CourseSession[], schedules: schedules as Schedule[], availabilities };
  }, [course.id]);
  const [editing, setEditing] = useState<Partial<CourseSession> | null>(null);
  const [slot, setSlot] = useState<Partial<Schedule> | null>(null);
  const { busy, run } = useAction();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const now = Date.now();
  const upcoming = data.sessions.filter((s) => new Date(s.ends_at).getTime() >= now);
  const past = data.sessions.filter((s) => new Date(s.ends_at).getTime() < now).reverse();

  // Crée les séances des 4 prochaines semaines à partir des créneaux récurrents
  const generate = () => run(async () => {
    const rows: Partial<CourseSession>[] = [];
    const existing = new Set(data.sessions.map((s) => new Date(s.starts_at).toISOString()));
    for (let d = 0; d < 28; d++) {
      const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + d);
      const iso = day.toISOString().slice(0, 10);
      for (const s of data.schedules) {
        if (s.day_of_week !== day.getUTCDay() || iso < s.valid_from || (s.valid_until && iso > s.valid_until)) continue;
        const starts = new Date(`${iso}T${s.start_time.slice(0, 5)}:00${DAKAR_OFFSET}`);
        if (starts.getTime() < Date.now() || existing.has(starts.toISOString())) continue;
        rows.push({ course_id: course.id, title: `${course.title} — ${DAYS[s.day_of_week]}`, room: s.room,
          starts_at: starts.toISOString(), ends_at: new Date(`${iso}T${s.end_time.slice(0, 5)}:00${DAKAR_OFFSET}`).toISOString() });
      }
    }
    if (!rows.length) throw new Error('Aucune nouvelle séance à créer (déjà programmées ou aucun créneau).');
    must(await supabase.from('course_sessions').insert(rows));
    await reload();
  }, 'Séances des 4 prochaines semaines programmées.');

  const avail = data.availabilities;
  const firstSlot = WEEK_ORDER.flatMap((d) => avail.filter((a) => a.day_of_week === d))[0];

  const saveSlot = (e: FormEvent) => {
    e.preventDefault();
    if (!slot) return;
    if (avail.length && !fitsAvailability(avail, slot.day_of_week!, slot.start_time!, slot.end_time!)
      && !window.confirm('Ce créneau est en dehors des disponibilités déclarées par l’intervenant. Continuer quand même ?')) return;
    void run(async () => {
      must(await supabase.from('schedules').insert({ course_id: course.id, day_of_week: slot.day_of_week,
        start_time: slot.start_time, end_time: slot.end_time, room: slot.room || null }));
      setSlot(null); await reload();
    }, 'Créneau ajouté.');
  };

  return (
    <div className="stack">
      {manage && (
        <div className="warn-box">
          <strong>📆 Disponibilités de l’intervenant : </strong>
          {avail.length ? availabilitySummary(avail) : <>non renseignées. <Link to="/profil#disponibilites">Les ajouter</Link> (intervenant).</>}
        </div>
      )}
      <div className="split">
        <section>
          <h3 className="section-title">Créneaux habituels</h3>
          {data.schedules.length ? (
            <ul className="list">
              {data.schedules.map((s) => (
                <li key={s.id} className="list-row">
                  <ScheduleLine s={s} />
                  {manage && <ConfirmButton variant="ghost" message="Supprimer ce créneau ?" onConfirm={() => void run(async () => {
                    must(await supabase.from('schedules').delete().eq('id', s.id)); await reload();
                  })}>🗑️</ConfirmButton>}
                </li>
              ))}
            </ul>
          ) : <p className="muted">Aucun créneau récurrent.</p>}
          {manage && (
            <div className="row">
              <Button variant="secondary" onClick={() => setSlot(firstSlot
                ? { day_of_week: firstSlot.day_of_week, start_time: firstSlot.start_time.slice(0, 5), end_time: firstSlot.end_time.slice(0, 5) }
                : { day_of_week: 1, start_time: '17:00', end_time: '19:00' })}>+ Créneau</Button>
              {data.schedules.length > 0 && <Button variant="ghost" loading={busy} onClick={() => void generate()}>⚡ Générer les séances (4 semaines)</Button>}
            </div>
          )}
        </section>
        <section>
          <h3 className="section-title">Prochaines séances</h3>
          {upcoming.length ? (
            <ul className="sessions">
              {upcoming.map((s) => (
                <div key={s.id}>
                  <SessionItem s={s} showCourse={false} />
                  {manage && (
                    <div className="row small-row">
                      {isLive(s) && <button className="link danger-link" onClick={() => {
                        if (!window.confirm('Terminer ce cours en direct maintenant ?')) return;
                        void run(async () => { await endLiveSession(s); await reload(); }, 'Direct terminé.');
                      }}>⏹ Terminer le direct</button>}
                      <button className="link" onClick={() => setEditing(s)}>Modifier</button>
                      {s.status !== 'cancelled' && !isLive(s) && <button className="link" onClick={() => void run(async () => {
                        must(await supabase.from('course_sessions').update({ status: 'cancelled' }).eq('id', s.id)); await reload();
                      }, 'Séance annulée.')}>Annuler la séance</button>}
                    </div>
                  )}
                </div>
              ))}
            </ul>
          ) : <p className="muted">Aucune séance à venir.</p>}
          {manage && <Button onClick={() => setEditing({ title: course.title, room: '' })}>+ Programmer une séance</Button>}
        </section>
      </div>

      {past.length > 0 && (
        <details>
          <summary className="section-title">Séances passées ({past.length})</summary>
          <ul className="sessions">{past.map((s) => <SessionItem key={s.id} s={s} showCourse={false} />)}</ul>
        </details>
      )}

      {editing && <SessionModal course={course} session={editing} availabilities={avail} onClose={() => setEditing(null)} onSaved={reload} />}
      {slot && (
        <Modal open onClose={() => setSlot(null)} title="Nouveau créneau récurrent">
          <form className="form" onSubmit={saveSlot}>
            {avail.length > 0 && (
              <div className="small"><strong>Disponibilités de l’intervenant :</strong>
                <div className="chips">
                  {WEEK_ORDER.flatMap((d) => avail.filter((a) => a.day_of_week === d)).map((a) => (
                    <button type="button" key={a.id} className="chip" onClick={() => setSlot({ ...slot, day_of_week: a.day_of_week,
                      start_time: a.start_time.slice(0, 5), end_time: a.end_time.slice(0, 5) })}>
                      {DAYS[a.day_of_week]} {a.start_time.slice(0, 5)}–{a.end_time.slice(0, 5)}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <Field label="Jour">
              <select value={slot.day_of_week} onChange={(e) => setSlot({ ...slot, day_of_week: Number(e.target.value) })}>
                {WEEK_ORDER.map((d) => <option key={d} value={d}>{DAYS[d]}</option>)}
              </select>
            </Field>
            {avail.length > 0 && !fitsAvailability(avail, slot.day_of_week!, slot.start_time!, slot.end_time!) && (
              <div className="warn-box">⚠️ En dehors des disponibilités de l’intervenant.</div>
            )}
            <div className="grid-2">
              <Field label="Début"><input type="time" value={slot.start_time} onChange={(e) => setSlot({ ...slot, start_time: e.target.value })} required /></Field>
              <Field label="Fin"><input type="time" value={slot.end_time} onChange={(e) => setSlot({ ...slot, end_time: e.target.value })} required /></Field>
            </div>
            <Field label="Salle / lieu"><input value={slot.room ?? ''} onChange={(e) => setSlot({ ...slot, room: e.target.value })} placeholder="Ex. : École de Khoulé, salle 2" /></Field>
            <div className="modal-actions"><Button type="submit" loading={busy}>Ajouter</Button></div>
          </form>
        </Modal>
      )}
    </div>
  );
}

/** Prochaine occurrence d'une disponibilité (heure de Dakar = UTC), sinon demain 17h. */
function nextAvailableStart(avail: Availability[]): { start: Date; end: Date } {
  for (let d = 1; d <= 7; d++) {
    const day = new Date(); day.setUTCHours(0, 0, 0, 0); day.setUTCDate(day.getUTCDate() + d);
    const a = avail.filter((x) => x.day_of_week === day.getUTCDay()).sort((x, y) => x.start_time.localeCompare(y.start_time))[0];
    if (a) {
      const iso = day.toISOString().slice(0, 10);
      return { start: new Date(`${iso}T${a.start_time.slice(0, 5)}:00${DAKAR_OFFSET}`), end: new Date(`${iso}T${a.end_time.slice(0, 5)}:00${DAKAR_OFFSET}`) };
    }
  }
  const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(17, 0, 0, 0);
  return { start, end: new Date(start.getTime() + 2 * 3600000) };
}

/** Jour et heures (Dakar = UTC) d'une séance, pour la comparer aux disponibilités. */
function dakarSlot(startIso: string, endIso: string) {
  const s = new Date(startIso); const e = new Date(endIso);
  const hm = (d: Date) => d.toISOString().slice(11, 16);
  return { day: s.getUTCDay(), start: hm(s), end: hm(e) };
}

function SessionModal({ course, session, availabilities, onClose, onSaved }:
  { course: Course; session: Partial<CourseSession>; availabilities: Availability[]; onClose: () => void; onSaved: () => void }) {
  const initial = session.starts_at
    ? { start: new Date(session.starts_at), end: new Date(session.ends_at!) }
    : nextAvailableStart(availabilities);
  const [f, setF] = useState({
    title: session.title ?? '', room: session.room ?? '', live_url: session.live_url ?? '', notes: session.notes ?? '',
    starts: toLocalInput(initial.start), ends: toLocalInput(initial.end),
    status: session.status ?? 'scheduled',
  });
  const { busy, run } = useAction();
  const outside = Boolean(availabilities.length && f.starts && f.ends && (() => {
    const s = dakarSlot(fromLocalInput(f.starts)!, fromLocalInput(f.ends)!);
    return !fitsAvailability(availabilities, s.day, s.start, s.end);
  })());
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (outside && !window.confirm('Cette séance est en dehors des disponibilités déclarées par l’intervenant. Continuer quand même ?')) return;
    void run(async () => {
      const row = { course_id: course.id, title: f.title, room: f.room || null, live_url: f.live_url || null, notes: f.notes || null,
        starts_at: fromLocalInput(f.starts), ends_at: fromLocalInput(f.ends), status: f.status };
      if (session.id) must(await supabase.from('course_sessions').update(row).eq('id', session.id));
      else must(await supabase.from('course_sessions').insert(row));
      onClose(); onSaved();
    }, session.id ? 'Séance modifiée.' : 'Séance programmée : les élèves sont notifiés.');
  };
  return (
    <Modal open onClose={onClose} title={session.id ? 'Modifier la séance' : 'Programmer une séance'}>
      <form className="form" onSubmit={save}>
        <Field label="Titre" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
        <div className="grid-2">
          <Field label="Début" required><input type="datetime-local" value={f.starts} onChange={(e) => setF({ ...f, starts: e.target.value })} required /></Field>
          <Field label="Fin" required><input type="datetime-local" value={f.ends} onChange={(e) => setF({ ...f, ends: e.target.value })} required /></Field>
        </div>
        {outside && <div className="warn-box">⚠️ En dehors des disponibilités de l’intervenant ({availabilitySummary(availabilities)}).</div>}
        <Field label="Salle / lieu"><input value={f.room} onChange={(e) => setF({ ...f, room: e.target.value })} /></Field>
        <Field label="Lien du cours en direct" hint="Jitsi, Google Meet, Zoom… (https://)">
          <div className="input-group">
            <input type="url" pattern="https://.*" value={f.live_url} onChange={(e) => setF({ ...f, live_url: e.target.value })} />
            <Button type="button" variant="secondary" onClick={() => setF({ ...f, live_url: jitsiRoom() })}>Créer un lien Jitsi</Button>
          </div>
        </Field>
        <Field label="Remarques"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        {session.id && (
          <Field label="Statut">
            <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as CourseSession['status'] })}>
              <option value="scheduled">Programmée</option><option value="done">Terminée</option><option value="cancelled">Annulée</option>
            </select>
          </Field>
        )}
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" loading={busy}>Enregistrer</Button>
        </div>
      </form>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Questions du cours
// ---------------------------------------------------------------------------
export function QuestionsPanel({ course, userId }: PanelProps) {
  const { data, error, loading, reload } = useLoad(async () =>
    must(await supabase.from('questions').select('*, author:profiles(first_name,last_name,role)')
      .eq('course_id', course.id).order('created_at', { ascending: false })) as unknown as Question[], [course.id]);
  const [f, setF] = useState({ title: '', body: '' });
  const { busy, run } = useAction();
  const navigate = useNavigate();

  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const ask = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const q = must(await supabase.from('questions').insert({ course_id: course.id, author_id: userId, title: f.title, body: f.body })
        .select('id').single()) as { id: string };
      navigate(`/questions/${q.id}`);
    }, 'Question envoyée à l’intervenant.');
  };

  return (
    <div className="split">
      <section>
        <h3 className="section-title">Questions posées</h3>
        {data.length === 0 ? <Empty icon="❓" title="Aucune question pour l’instant" /> : <QuestionList questions={data} />}
      </section>
      <section>
        <h3 className="section-title">Poser une question</h3>
        <form className="form card" onSubmit={ask}>
          <Field label="Sujet" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required minLength={3} /></Field>
          <Field label="Ma question" required><textarea rows={5} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required /></Field>
          <Button type="submit" loading={busy}>Envoyer</Button>
        </form>
      </section>
    </div>
  );
}

const Q_STATUS: Record<string, { label: string; tone: 'warning' | 'success' | 'neutral' }> = {
  open: { label: 'En attente', tone: 'warning' }, answered: { label: 'Répondue', tone: 'success' }, closed: { label: 'Fermée', tone: 'neutral' },
};

export function QuestionList({ questions, showCourse }: { questions: Question[]; showCourse?: boolean }) {
  return (
    <ul className="list">
      {questions.map((q) => (
        <li key={q.id}>
          <Link to={`/questions/${q.id}`} className="question-row">
            <div>
              <strong>{q.title}</strong>
              <span className="small muted">
                {fullName(q.author)} · {timeAgo(q.created_at)}{showCourse && q.course ? ` · ${q.course.title}` : ''}
              </span>
            </div>
            <div className="row">
              {q.is_hidden && <Badge tone="danger">Masquée</Badge>}
              <Badge tone={Q_STATUS[q.status].tone}>{Q_STATUS[q.status].label}</Badge>
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ---------------------------------------------------------------------------
// Fil de discussion du cours (temps réel)
// ---------------------------------------------------------------------------
export function DiscussionPanel({ course, manage, userId }: PanelProps) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const { busy, run } = useAction();
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const load = async () => {
      const { data } = await supabase.from('messages')
        .select('*, sender:profiles!messages_sender_id_fkey(first_name,last_name,role)')
        .eq('course_id', course.id).order('created_at').limit(200);
      setMessages((data as unknown as Message[]) ?? []);
      setLoading(false);
    };
    void load();
    const ch = supabase.channel(`course-${course.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: `course_id=eq.${course.id}` }, () => void load())
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [course.id]);

  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [messages.length]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    void run(async () => {
      must(await supabase.from('messages').insert({ sender_id: userId, course_id: course.id, body: text.trim() }));
      setText('');
    });
  };

  if (loading) return <Spinner />;
  return (
    <div className="chat">
      <div className="chat-scroll">
        {messages.length === 0 && <Empty icon="💬" title="Lancez la discussion !">Échangez avec la classe et l’intervenant.</Empty>}
        {messages.map((m) => (
          <div key={m.id} className={`bubble-row ${m.sender_id === userId ? 'mine' : ''}`}>
            <Avatar person={m.sender} size={30} />
            <div className={`bubble ${m.is_hidden ? 'hidden-msg' : ''} ${m.sender?.role === 'instructor' ? 'teacher' : ''}`}>
              <span className="bubble-meta">{fullName(m.sender)}{m.sender?.role === 'instructor' && ' · Intervenant'} · {timeAgo(m.created_at)}</span>
              <p>{m.body}</p>
              {manage && (
                <button className="link small" onClick={() => void run(async () => {
                  must(await supabase.from('messages').update({ is_hidden: !m.is_hidden }).eq('id', m.id));
                })}>{m.is_hidden ? 'Rétablir' : 'Masquer'}</button>
              )}
              <ReportButton kind="message" id={m.id} authorId={m.sender_id} />
            </div>
          </div>
        ))}
        <div ref={bottom} />
      </div>
      <form className="chat-input" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Écrire un message à la classe…" maxLength={4000} aria-label="Message" />
        <Button type="submit" loading={busy}>Envoyer</Button>
      </form>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Élèves inscrits et progression (intervenant / admin)
// ---------------------------------------------------------------------------
interface ProgressRow {
  student_id: string; first_name: string; last_name: string; enrolled_at: string;
  lessons_done: number; lessons_total: number; submissions: number; assignments_total: number; average_pct: number | null;
}

interface QuizRow { student_id: string; quizzes_done: number; quizzes_total: number; best_pct: number | null }

export function StudentsPanel({ course, isAdmin }: PanelProps & { isAdmin?: boolean }) {
  const { data, error, loading, reload } = useLoad(async () => {
    const [rows, quiz] = await Promise.all([
      supabase.rpc('course_progress', { p_course: course.id }).then(must),
      supabase.rpc('course_quiz_progress', { p_course: course.id }).then(must),
    ]);
    const byStudent = new Map((quiz as QuizRow[]).map((q) => [q.student_id, q]));
    return (rows as ProgressRow[]).map((r) => ({ ...r, quiz: byStudent.get(r.student_id) }));
  }, [course.id]);
  const { run } = useAction();
  if (loading) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;
  const enrollForm = isAdmin && <AdminEnroll course={course} enrolled={data.map((s) => s.student_id)} onDone={reload} />;
  if (!data.length) return <>{enrollForm}<Empty icon="🎒" title="Aucun élève inscrit">Les élèves de la classe peuvent s’inscrire dès que le cours est publié.</Empty></>;
  return (
    <div className="table-wrap">
      {enrollForm}
      <table className="table">
        <thead><tr><th>Élève</th><th>Leçons</th><th>Devoirs rendus</th><th>Moyenne</th><th>Quiz</th><th /></tr></thead>
        <tbody>
          {data.map((s) => (
            <tr key={s.student_id}>
              <td><strong>{s.first_name} {s.last_name}</strong><br /><span className="small muted">inscrit {timeAgo(s.enrolled_at)}</span></td>
              <td style={{ minWidth: 130 }}><span className="small">{s.lessons_done}/{s.lessons_total}</span><Progress value={Number(s.lessons_done)} max={Number(s.lessons_total)} /></td>
              <td>{s.submissions}/{s.assignments_total}</td>
              <td>{s.average_pct !== null ? `${(Number(s.average_pct) / 5).toFixed(1)}/20` : '—'}</td>
              <td>{s.quiz?.quizzes_total ? <>{s.quiz.quizzes_done}/{s.quiz.quizzes_total}{s.quiz.best_pct !== null && <><br /><span className="small muted">{pctOn20(s.quiz.best_pct)}</span></>}</> : '—'}</td>
              <td className="row">
                <Link className="btn btn-ghost" to={`/messages?avec=${s.student_id}`}>💬</Link>
                <ConfirmButton variant="ghost" message={`Désinscrire ${s.first_name} de ce cours ?`} onConfirm={() => void run(async () => {
                  must(await supabase.from('enrollments').delete().eq('course_id', course.id).eq('student_id', s.student_id)); await reload();
                }, 'Élève désinscrit.')}>Retirer</ConfirmButton>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** L'administrateur inscrit directement un élève à un cours. */
function AdminEnroll({ course, enrolled, onDone }: { course: Course; enrolled: string[]; onDone: () => void }) {
  const [allClasses, setAllClasses] = useState(false);
  const [studentId, setStudentId] = useState('');
  const { busy, run } = useAction();
  const { data: students } = useLoad(async () => {
    let q = supabase.from('profiles').select('id, first_name, last_name, student:students!inner(class_id)')
      .eq('role', 'student').eq('status', 'active').order('last_name');
    if (!allClasses) q = q.eq('student.class_id', course.class_id);
    return must(await q) as unknown as { id: string; first_name: string; last_name: string }[];
  }, [course.class_id, allClasses]);
  const options = (students ?? []).filter((s) => !enrolled.includes(s.id));

  const enroll = (e: FormEvent) => {
    e.preventDefault();
    if (!studentId) return;
    void run(async () => {
      must(await supabase.from('enrollments').upsert(
        { course_id: course.id, student_id: studentId, status: 'active' }, { onConflict: 'course_id,student_id' }));
      setStudentId('');
      onDone();
    }, 'Élève inscrit au cours.');
  };

  return (
    <form className="admin-enroll" onSubmit={enroll}>
      <select value={studentId} onChange={(e) => setStudentId(e.target.value)} aria-label="Élève à inscrire">
        <option value="">{options.length ? 'Inscrire un élève…' : 'Aucun élève disponible'}</option>
        {options.map((s) => <option key={s.id} value={s.id}>{fullName(s)}</option>)}
      </select>
      <label className="check"><input type="checkbox" checked={allClasses} onChange={(e) => setAllClasses(e.target.checked)} />
        <span>Toutes les classes</span></label>
      <Button type="submit" loading={busy} disabled={!studentId}>Inscrire</Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Paramètres du cours
// ---------------------------------------------------------------------------
export function CourseSettingsPanel({ course, userId, onSaved, isAdmin }: PanelProps & { onSaved: () => void; isAdmin: boolean }) {
  const { data: ref } = useRefData();
  const navigate = useNavigate();
  const { data: allowed } = useLoad(async () =>
    must(await supabase.from('teaching_assignments').select('class_id, subject_id').eq('instructor_id', course.instructor_id)) as
      { class_id: number; subject_id: number }[], [course.instructor_id]);
  const [f, setF] = useState({ title: course.title, description: course.description ?? '', status: course.status,
    pair: `${course.class_id}:${course.subject_id}`, format: course.format ?? 'cours' });
  const { busy, run } = useAction();

  if (!ref || !allowed) return <Spinner />;
  const pairs = isAdmin
    ? ref.classSubjects
    : allowed;
  const label = (p: { class_id: number; subject_id: number }) =>
    `${ref.classes.find((c) => c.id === p.class_id)?.code} · ${ref.subjects.find((s) => s.id === p.subject_id)?.name}`;

  const save = (e: FormEvent) => {
    e.preventDefault();
    const [class_id, subject_id] = f.pair.split(':').map(Number);
    void run(async () => {
      must(await supabase.from('courses').update({ title: f.title, description: f.description, status: f.status, format: f.format, class_id, subject_id }).eq('id', course.id));
      onSaved();
    }, 'Cours mis à jour.');
  };

  return (
    <form className="form narrow" onSubmit={save}>
      <Field label="Titre" required><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required /></Field>
      <Field label="Description"><textarea rows={4} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
      <div className="grid-2">
        <Field label="Classe et matière">
          <select value={f.pair} onChange={(e) => setF({ ...f, pair: e.target.value })}>
            {pairs.map((p) => <option key={`${p.class_id}:${p.subject_id}`} value={`${p.class_id}:${p.subject_id}`}>{label(p)}</option>)}
          </select>
        </Field>
        <Field label="Statut">
          <select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Course['status'] })}>
            {Object.entries(COURSE_STATUS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Format">
          <select value={f.format} onChange={(e) => setF({ ...f, format: e.target.value as Course['format'] })}>
            {Object.entries(COURSE_FORMAT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </div>
      <p className="small muted">Publier le cours le rend visible à tous les élèves de la classe (ils sont notifiés).</p>
      <div className="row">
        <Button type="submit" loading={busy}>Enregistrer</Button>
        <ConfirmButton variant="ghost" message="Supprimer définitivement ce cours et tout son contenu ?" onConfirm={() => void run(async () => {
          must(await supabase.from('courses').delete().eq('id', course.id));
          navigate(isAdmin ? '/admin/cours' : '/intervenant/cours');
        }, 'Cours supprimé.')}>Supprimer le cours</ConfirmButton>
      </div>
      <p className="small muted">Créé le {formatDateTime(course.created_at)} · {userId === course.instructor_id ? 'Vous êtes l’intervenant responsable.' : `Intervenant : ${fullName(course.instructor)}`}</p>
    </form>
  );
}
