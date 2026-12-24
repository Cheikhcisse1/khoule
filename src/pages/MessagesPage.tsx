import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { fetchAll, must, supabase } from '../lib/supabase';
import { useKeepPlace } from '../lib/hooks';
import { fullName, timeAgo } from '../lib/format';
import { STAFF_TITLES } from '../lib/schools';
import type { Message, Profile } from '../lib/types';
import { Avatar, Button, Empty, PageHeader, Spinner, useAction } from '../components/ui';
import { ReportButton } from '../components/Report';

type Contact = Pick<Profile, 'id' | 'first_name' | 'last_name' | 'role'>;

const RECENT = 1000;   // derniers messages, toutes conversations confondues
const OLDER = 200;     // puis conversation par conversation, à la demande
const LABELS = 300;    // people_labels() traite 300 personnes au maximum par appel

/** Réunit deux listes de messages sans doublon, du plus ancien au plus récent. */
function merge(a: Message[], b: Message[]): Message[] {
  const all = new Map([...a, ...b].map((m) => [m.id, m]));
  return [...all.values()].sort((x, y) => (x.created_at < y.created_at ? -1 : x.created_at > y.created_at ? 1 : 0));
}

export function MessagesPage() {
  const { profile } = useAuth();
  const uid = profile!.id;
  const [params, setParams] = useSearchParams();
  const partnerId = params.get('avec');

  const [messages, setMessages] = useState<Message[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [labels, setLabels] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState('');
  const [partial, setPartial] = useState(false);                       // des messages plus anciens existent
  const [complete, setComplete] = useState<Record<string, boolean>>({}); // conversations lues jusqu'au début
  const [text, setText] = useState('');
  const { busy, run } = useAction();
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const [msgs, people] = await Promise.all([
      supabase.from('messages').select('*').is('course_id', null)
        .or(`sender_id.eq.${uid},recipient_id.eq.${uid}`).order('created_at', { ascending: false }).limit(RECENT).then(must),
      // Un élève ne peut écrire qu'aux intervenants et à l'administration
      fetchAll<Contact>((from, to) => {
        const q = supabase.from('profiles').select('id, first_name, last_name, role').neq('id', uid).eq('status', 'active').neq('role', 'parent');
        return (profile!.role === 'student' ? q.neq('role', 'student') : q).order('last_name').order('id').range(from, to);
      }),
    ]);
    setMessages((m) => merge(m, msgs as Message[]));
    setPartial(msgs.length >= RECENT);
    const list = people;
    setContacts(list);
    setLoading(false);
    // Fonction des responsables d'établissement et « Étudiant » pour le supérieur (au lieu de « Intervenant » / « Élève »)
    const groups = Array.from({ length: Math.ceil(list.length / LABELS) }, (_, i) => list.slice(i * LABELS, (i + 1) * LABELS).map((p) => p.id));
    const extra = (await Promise.all(groups.map((p_ids) => supabase.rpc('people_labels', { p_ids })))).flatMap((r) => r.data ?? []);
    const map: Record<string, string> = {};
    for (const p of list) map[p.id] = p.role === 'admin' ? 'Administrateur' : p.role === 'student' ? 'Élève' : 'Intervenant';
    for (const x of extra as { id: string; staff_title: string | null; school_name: string | null; higher_student: boolean }[]) {
      if (x.staff_title) map[x.id] = `${STAFF_TITLES[x.staff_title] ?? 'Responsable'}${x.school_name ? ` · ${x.school_name}` : ''}`;
      else if (x.higher_student) map[x.id] = 'Étudiant';
    }
    setLabels(map);
  }, [uid, profile]);

  useEffect(() => {
    void load();
    const ch = supabase.channel(`dm-${uid}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages', filter: `recipient_id=eq.${uid}` },
        (p) => setMessages((m) => merge(m, [p.new as Message])))
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [uid, load]);

  const conversations = useMemo(() => {
    const map = new Map<string, { last: Message; unread: number }>();
    for (const m of messages) {
      const other = m.sender_id === uid ? m.recipient_id! : m.sender_id;
      const cur = map.get(other);
      const unread = (cur?.unread ?? 0) + (m.recipient_id === uid && !m.read_at ? 1 : 0);
      map.set(other, { last: m, unread });
    }
    return Array.from(map.entries()).sort((a, b) => b[1].last.created_at.localeCompare(a[1].last.created_at));
  }, [messages, uid]);

  const thread = messages.filter((m) => (m.sender_id === partnerId && m.recipient_id === uid) || (m.sender_id === uid && m.recipient_id === partnerId));
  const partner = contacts.find((c) => c.id === partnerId);

  // Messages de cette conversation antérieurs à ceux déjà affichés
  const loadOlder = useCallback(async (other: string, before?: string) => {
    let q = supabase.from('messages').select('*').is('course_id', null).in('sender_id', [uid, other]).in('recipient_id', [uid, other]);
    if (before) q = q.lte('created_at', before);
    const rows = must(await q.order('created_at', { ascending: false }).limit(OLDER)) as Message[];
    setMessages((m) => merge(m, rows));
    if (rows.length < OLDER) setComplete((c) => ({ ...c, [other]: true }));
  }, [uid]);
  const hasOlder = Boolean(partnerId && partial && !complete[partnerId]);

  // Conversation ancienne, absente des derniers messages : on la charge à l'ouverture
  const missing = hasOlder && !thread.length;
  useEffect(() => {
    if (missing && partnerId) void run(() => loadOlder(partnerId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [missing, partnerId, loadOlder]);

  // Marque comme lus les messages reçus de l'interlocuteur ouvert
  useEffect(() => {
    if (!partnerId) return;
    const unread = messages.filter((m) => m.sender_id === partnerId && m.recipient_id === uid && !m.read_at);
    if (!unread.length) return;
    const now = new Date().toISOString();
    setMessages((ms) => ms.map((m) => (unread.some((u) => u.id === m.id) ? { ...m, read_at: now } : m)));
    void supabase.from('messages').update({ read_at: now }).in('id', unread.map((u) => u.id));
  }, [partnerId, messages, uid]);

  // Suit le dernier message ; charger les anciens ne fait pas redescendre
  const box = useKeepPlace(thread[0]?.id, partnerId);
  const lastId = thread[thread.length - 1]?.id;
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }); }, [lastId, partnerId]);

  const send = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim() || !partnerId) return;
    void run(async () => {
      const m = must(await supabase.from('messages').insert({ sender_id: uid, recipient_id: partnerId, body: text.trim() }).select().single()) as Message;
      setMessages((ms) => merge(ms, [m]));
      setText('');
    });
  };

  if (loading) return <Spinner />;
  const name = (id: string) => fullName(contacts.find((c) => c.id === id));
  const filtered = contacts.filter((c) => fullName(c).toLowerCase().includes(filter.toLowerCase()));

  return (
    <>
      <PageHeader title="Messages" subtitle={profile!.role === 'student'
        ? 'Échangez avec vos intervenants. Restez poli et ne partagez pas d’informations personnelles.' : undefined} />
      <div className={`messenger ${partnerId ? 'has-thread' : ''}`}>
        <aside className="conv-list">
          <input className="conv-search" aria-label="Rechercher un contact" placeholder="Rechercher un contact…" value={filter} onChange={(e) => setFilter(e.target.value)} />
          {filter ? (
            <ul>
              {filtered.slice(0, 30).map((c) => (
                <li key={c.id}><button className="conv" onClick={() => { setParams({ avec: c.id }); setFilter(''); }}>
                  <Avatar person={c} size={34} /><span><strong>{fullName(c)}</strong><small>{labels[c.id]}</small></span>
                </button></li>
              ))}
              {!filtered.length && <li className="muted pad">Aucun contact.</li>}
            </ul>
          ) : (
            <ul>
              {conversations.map(([other, info]) => (
                <li key={other}>
                  <button className={`conv ${other === partnerId ? 'active' : ''}`} onClick={() => setParams({ avec: other })}>
                    <Avatar person={contacts.find((c) => c.id === other)} size={34} />
                    <span>
                      <strong>{name(other)}</strong>
                      <small className="clamp-1">{info.last.sender_id === uid ? 'Vous : ' : ''}{info.last.body}</small>
                    </span>
                    {info.unread > 0 && <span className="bell-count static">{info.unread}</span>}
                  </button>
                </li>
              ))}
              {!conversations.length && <li className="muted pad">Aucune conversation. Recherchez un contact ci-dessus.</li>}
            </ul>
          )}
        </aside>

        <section className="chat">
          {partnerId ? (
            <>
              <header className="chat-head">
                <button className="icon-btn back-btn" onClick={() => setParams({})} aria-label="Retour">←</button>
                <Avatar person={partner} size={34} />
                <div><strong>{fullName(partner)}</strong><br /><small className="muted">{partner ? labels[partner.id] : ''}</small></div>
              </header>
              <div className="chat-scroll" ref={box}>
                {thread.length === 0 && (hasOlder && busy ? <Spinner /> : !hasOlder && <Empty icon="chat" title="Démarrez la conversation" />)}
                {hasOlder && (thread.length > 0 || !busy) && (
                  <Button variant="ghost" loading={busy} onClick={() => void run(() => loadOlder(partnerId, thread[0]?.created_at))}>Messages plus anciens</Button>
                )}
                {thread.map((m) => (
                  <div key={m.id} className={`bubble-row ${m.sender_id === uid ? 'mine' : ''}`}>
                    <div className="bubble">
                      <p>{m.body}</p>
                      <span className="bubble-meta">{timeAgo(m.created_at)}{m.sender_id === uid && m.read_at ? ' · Lu' : ''}</span>
                      <ReportButton kind="message" id={m.id} authorId={m.sender_id} />
                    </div>
                  </div>
                ))}
                <div ref={bottom} />
              </div>
              <form className="chat-input" onSubmit={send}>
                <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Écrire un message…" maxLength={4000} aria-label="Message" />
                <Button type="submit" loading={busy}>Envoyer</Button>
              </form>
            </>
          ) : (
            <Empty icon="chat" title="Sélectionnez une conversation" />
          )}
        </section>
      </div>
    </>
  );
}
