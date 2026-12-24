import { useState } from 'react';
import { Link } from 'react-router';
import { fetchContents, type SupportContent } from '../../lib/progress';
import type { IconName } from '../../lib/icons';
import { Icon } from '../Icon';

const KIND: Record<SupportContent['kind'], { icon: IconName; label: string; to: (c: SupportContent) => string }> = {
  quiz: { icon: 'quiz', label: 'Quiz', to: (c) => `/quiz/${c.id}` },
  video: { icon: 'movie', label: 'Vidéo', to: (c) => `/videos/${c.id}` },
  document: { icon: 'description', label: 'Document', to: () => '/documents' },
};

/** Quiz, vidéos et documents de la matière et du niveau de l'élève. Chargés seulement quand on ouvre la liste. */
export function SupportContents({ studentId, subjectId, title }: { studentId: string; subjectId: number; title: string }) {
  const [rows, setRows] = useState<SupportContent[] | null>(null);
  const [error, setError] = useState('');
  const load = () => { setError(''); fetchContents(studentId, subjectId).then(setRows, (e: Error) => setError(e.message)); };
  return (
    <details className="small support-contents" onToggle={(e) => { if (e.currentTarget.open && !rows) load(); }}>
      <summary>{title}</summary>
      {error ? <p className="muted">{error} <button type="button" className="link" onClick={load}>Réessayer</button></p>
        : !rows ? <p className="muted">Chargement…</p>
        : !rows.length ? <p className="muted">Rien de publié pour ce niveau dans cette matière.</p> : (
          <ul>{rows.map((c) => (
            <li key={`${c.kind}-${c.id}`}><Icon name={KIND[c.kind].icon} /> <span><Link to={KIND[c.kind].to(c)}>{c.title}</Link> <span className="muted">{KIND[c.kind].label}{c.detail ? ` · ${c.detail}` : ''}</span></span></li>
          ))}</ul>
        )}
    </details>
  );
}
