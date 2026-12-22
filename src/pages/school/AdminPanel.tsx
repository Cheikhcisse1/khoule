import { useState } from 'react';
import { useAuth } from '../../auth/AuthProvider';
import { fullName } from '../../lib/format';
import { STAFF_TITLES, isHigher } from '../../lib/schools';
import type { SchoolProgram, SchoolStaff } from '../../lib/types';
import { PrintSheet } from '../../components/ReportCards';
import { Button, Card, Empty } from '../../components/ui';
import type { SchoolStudent, ClassRef } from './shared';

// Administratif : registre des inscrits, export, certificats de scolarité
export function AdminPanel({ st, students, cls, programs, onFollow }: {
  st: SchoolStaff; students: SchoolStudent[]; cls: (id: number | null) => ClassRef | undefined;
  programs: SchoolProgram[]; onFollow: (s: SchoolStudent) => void;
}) {
  const { profile } = useAuth();
  const higher = isHigher(st.school?.kind);
  const [classId, setClassId] = useState('');
  const [q, setQ] = useState('');
  const [print, setPrint] = useState<SchoolStudent[] | null>(null);
  const list = students.filter((s) => (!classId || String(s.class_id) === classId) && fullName(s.profile).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => a.profile.last_name.localeCompare(b.profile.last_name));
  const prog = (id: string | null) => programs.find((p) => p.id === id)?.name ?? '';
  const classes = [...new Map(students.map((s) => [s.class_id, cls(s.class_id)])).values()].filter(Boolean) as ClassRef[];
  const year = (() => { const d = new Date(); const y = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1; return `${y}-${y + 1}`; })();

  const exportCsv = () => {
    const cell = (v: unknown) => { const t = String(v ?? ''); return /[;"\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const rows = [['Nom', 'Prénom', higher ? 'Niveau' : 'Classe', ...(higher ? ['Filière'] : []), 'Année de naissance', 'Téléphone', 'Parent / tuteur', 'Lien', 'Téléphone tuteur', 'E-mail tuteur', 'Accord tuteur']];
    for (const s of list) rows.push([s.profile.last_name, s.profile.first_name, cls(s.class_id)?.name ?? '', ...(higher ? [prog(s.program_id)] : []),
      String(s.birth_year ?? ''), s.phone ?? '', s.guardian_name ?? '', s.guardian_relation ?? '', s.guardian_phone ?? '', s.guardian_email ?? '', s.guardian_consent ? 'oui' : 'non']);
    const blob = new Blob(['﻿' + rows.map((r) => r.map(cell).join(';')).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `registre-${(st.school?.name ?? 'ecole').replace(/[^\p{L}\p{N}]+/gu, '-')}.csv`;
    document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  };

  return (
    <>
      <div className="toolbar">
        <input placeholder="Rechercher un nom…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" />
        <select value={classId} onChange={(e) => setClassId(e.target.value)} aria-label="Classe">
          <option value="">Toutes les classes</option>
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <Button variant="secondary" onClick={exportCsv} disabled={!list.length}>Exporter le registre (CSV)</Button>
        <Button variant="secondary" onClick={() => setPrint(list)} disabled={!list.length}>Certificats de scolarité ({list.length})</Button>
      </div>
      {list.length ? (
        <div className="table-wrap card">
          <table className="table">
            <thead><tr><th>Nom</th><th>{higher ? 'Niveau' : 'Classe'}</th>{higher && <th>Filière</th>}<th>Naissance</th><th>Parent / tuteur</th><th /></tr></thead>
            <tbody>
              {list.map((s) => (
                <tr key={s.profile_id}>
                  <td><strong>{s.profile.last_name.toUpperCase()}</strong> {s.profile.first_name}</td>
                  <td>{cls(s.class_id)?.name}</td>
                  {higher && <td>{prog(s.program_id) || '—'}</td>}
                  <td>{s.birth_year ?? '—'}</td>
                  <td className="small">{s.guardian_name ?? '—'}{s.guardian_phone ? ` · ${s.guardian_phone}` : ''}</td>
                  <td className="row">
                    <Button variant="secondary" onClick={() => onFollow(s)}>Suivi</Button>
                    <Button variant="ghost" onClick={() => setPrint([s])}>Certificat</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <Card><Empty icon="folder_open" title="Aucun inscrit validé" /></Card>}
      <p className="small muted">Registre des {higher ? 'étudiants' : 'élèves'} validés de l’établissement. Données personnelles : à ne partager qu’avec l’équipe.</p>

      {print && (
        <PrintSheet onDone={() => setPrint(null)}>
          {print.map((s) => (
            <section key={s.profile_id} className="report-card certificate">
              <header className="rc-head">
                <div><strong className="rc-school">{st.school?.name}</strong><span>{st.school?.city ?? ''}</span></div>
                <div className="rc-title"><strong>Certificat de scolarité</strong><span>Année {year}</span></div>
              </header>
              <p className="cert-body">
                Je soussigné(e), <strong>{fullName(profile)}</strong>, {(STAFF_TITLES[st.title] ?? 'responsable').toLowerCase()} de <strong>{st.school?.name}</strong>,
                certifie que <strong>{s.profile.last_name.toUpperCase()} {s.profile.first_name}</strong>
                {s.birth_year ? <>, né(e) en {s.birth_year},</> : ''} est régulièrement inscrit(e) en <strong>{cls(s.class_id)?.name}</strong>
                {higher && s.program_id ? <>, filière <strong>{prog(s.program_id)}</strong>,</> : ''} au titre de l’année {year}.
              </p>
              <p className="cert-body">Le présent certificat est délivré à l’intéressé(e) pour servir et valoir ce que de droit.</p>
              <p className="cert-place">Fait à {st.school?.city || '…………………'}, le {new Date().toLocaleDateString('fr-FR')}</p>
              <div className="rc-sign"><div /><div><span>Signature et cachet de la direction</span><div className="rc-box" /></div></div>
              <footer className="rc-foot">Document édité depuis Khoulé Éducation</footer>
            </section>
          ))}
        </PrintSheet>
      )}
    </>
  );
}
