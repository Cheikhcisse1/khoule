import { useEffect, useRef, useState, type FormEvent } from 'react';
import { must, supabase } from '../../lib/supabase';
import { fullName, timeAgo } from '../../lib/format';
import type { Message } from '../../lib/types';
import { Avatar, Button, Empty, Spinner, useAction } from '../ui';
import type { PanelProps } from './ContentPanels';
import { ReportButton } from '../Report';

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
        {messages.length === 0 && <Empty icon="chat" title="Lancez la discussion !">Échangez avec la classe et l’intervenant.</Empty>}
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
