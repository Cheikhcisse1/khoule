import { useState, type FormEvent } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { REPORT_REASONS, type ReportKind } from '../lib/reports';
import { Icon } from './Icon';
import { Button, Field, Modal, useAction } from './ui';

/** « Signaler » : envoie le contenu à l'administration. Ni son auteur ni l'intervenant n'en sont informés. */
export function ReportButton({ kind, id, authorId, icon }: { kind: ReportKind; id: string; authorId?: string | null; icon?: boolean }) {
  const { profile } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const { busy, run } = useAction();
  // L'administration modère directement ; on ne signale pas son propre contenu
  if (!profile || profile.role === 'admin' || authorId === profile.id) return null;

  const send = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const res = await supabase.from('content_reports').insert({ kind, ref_id: id, reason, details: details.trim() || null });
      if (res.error?.code === '23505') throw new Error('Vous avez déjà signalé ce contenu : l’administration va l’examiner.');
      must(res);
      setOpen(false); setReason(''); setDetails('');
    }, 'Merci. L’administration va examiner ce contenu.');
  };

  return (
    <>
      {icon
        ? <button type="button" className="btn btn-ghost" onClick={() => setOpen(true)} aria-label="Signaler ce contenu" title="Signaler"><Icon name="flag" /></button>
        : <button type="button" className="link small" onClick={() => setOpen(true)}>Signaler</button>}
      <Modal open={open} onClose={() => setOpen(false)} title="Signaler ce contenu">
        <form className="form" onSubmit={send}>
          <Field label="Quel est le problème ?" required>
            <select value={reason} onChange={(e) => setReason(e.target.value)} required>
              <option value="">Choisir…</option>
              {Object.entries(REPORT_REASONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <Field label="Précisions (facultatif)">
            <textarea rows={3} maxLength={500} value={details} onChange={(e) => setDetails(e.target.value)} />
          </Field>
          {reason === 'harcelement' && (
            <div className="warn-box">Si vous vous sentez en danger, parlez-en tout de suite à un parent ou à un adulte de confiance.</div>
          )}
          <p className="small muted">Votre signalement est lu par l’administration seulement. L’auteur du contenu n’en est pas informé.</p>
          <div className="modal-actions">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Annuler</Button>
            <Button type="submit" loading={busy}>Envoyer</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
