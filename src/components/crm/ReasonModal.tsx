import { useState, type FormEvent } from 'react';
import { fullName } from '../../lib/format';
import type { PersonName } from '../../lib/types';
import { Button, Field, Modal } from '../ui';

const TEXT = {
  to_check: { title: 'Demander une précision à', label: 'Que doit compléter ou corriger cette personne ?', button: 'Envoyer la demande', variant: 'primary',
    after: 'Son compte reste fermé. Elle peut corriger son dossier et vous le renvoyer.' },
  rejected: { title: 'Refuser l’inscription de', label: 'Motif du refus', button: 'Refuser', variant: 'danger',
    after: 'Son compte reste fermé. Vous pourrez revenir sur cette décision.' },
  suspended: { title: 'Suspendre le compte de', label: 'Motif de la suspension', button: 'Suspendre', variant: 'danger',
    after: 'La personne perd l’accès tout de suite. Ses données sont gardées et vous pourrez réactiver le compte.' },
} as const;
export type MotivatedDecision = keyof typeof TEXT;

/** Décision qui demande un motif. Il est envoyé à la personne : on le dit avant qu'il soit écrit. */
export function ReasonModal({ decision, person, initial = '', title, after, busy, onClose, onConfirm }:
  { decision: MotivatedDecision; person: PersonName; initial?: string; title?: string; after?: string; busy?: boolean; onClose: () => void; onConfirm: (reason: string) => void }) {
  const [reason, setReason] = useState(initial);
  const t = TEXT[decision];
  return (
    <Modal open onClose={onClose} title={`${title ?? t.title} ${fullName(person)}`}>
      <form className="form" onSubmit={(e: FormEvent) => { e.preventDefault(); if (reason.trim()) onConfirm(reason.trim()); }}>
        <Field label={t.label} required hint="La personne lira ce texte. Il reste dans l’historique de son compte.">
          <textarea rows={4} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} required autoFocus />
        </Field>
        <p className="small muted" style={{ margin: 0 }}>{after ?? t.after}</p>
        <div className="modal-actions">
          <Button type="button" variant="ghost" onClick={onClose}>Annuler</Button>
          <Button type="submit" variant={t.variant} loading={busy} disabled={!reason.trim()}>{t.button}</Button>
        </div>
      </form>
    </Modal>
  );
}
