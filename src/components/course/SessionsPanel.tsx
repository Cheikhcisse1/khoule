import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { must, supabase } from '../../lib/supabase';
import { useLoad } from '../../lib/hooks';
import { DAYS, fromLocalInput, toLocalInput } from '../../lib/format';
import type { Course, CourseSession, Schedule } from '../../lib/types';
import { Icon } from '../Icon';
import { Button, ConfirmButton, ErrorBox, Field, Modal, Spinner, useAction } from '../ui';
import { ScheduleLine, SessionItem } from '../CourseBits';
import type { PanelProps } from './ContentPanels';
import { WEEK_ORDER, availabilitySummary, fetchAvailabilities, fitsAvailability, type Availability } from '../Availability';
import { endLiveSession, isLive, jitsiRoom } from '../LiveNow';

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
          <strong><Icon name="event_available" /> Disponibilités de l’intervenant : </strong>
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
                  })} aria-label="Supprimer" title="Supprimer"><Icon name="delete" /></ConfirmButton>}
                </li>
              ))}
            </ul>
          ) : <p className="muted">Aucun créneau récurrent.</p>}
          {manage && (
            <div className="row">
              <Button variant="secondary" onClick={() => setSlot(firstSlot
                ? { day_of_week: firstSlot.day_of_week, start_time: firstSlot.start_time.slice(0, 5), end_time: firstSlot.end_time.slice(0, 5) }
                : { day_of_week: 1, start_time: '17:00', end_time: '19:00' })}>+ Créneau</Button>
              {data.schedules.length > 0 && <Button variant="ghost" loading={busy} onClick={() => void generate()}><Icon name="bolt" /> Générer les séances (4 semaines)</Button>}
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
                      }}><Icon name="stop_circle" /> Terminer le direct</button>}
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
              <div className="warn-box"><Icon name="warning" /> En dehors des disponibilités de l’intervenant.</div>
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
        {outside && <div className="warn-box"><Icon name="warning" /> En dehors des disponibilités de l’intervenant ({availabilitySummary(availabilities)}).</div>}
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
