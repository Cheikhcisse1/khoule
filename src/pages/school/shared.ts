import type { PersonName, ReviewState, Student } from '../../lib/types';

// Vie scolaire d'un établissement partenaire : planning, liste d'appel, suivi de l'élève, administratif.
// Les droits sont vérifiés par la base (can_take_roll, staff_sees_student…) : l'écran ne fait qu'afficher.

export type SchoolStudent = Student & { profile: PersonName & { status: string; review_state: ReviewState | null } };
export interface ClassRef { id: number; code: string; name: string }
export interface StudentGrade { student_id: string; score: number; max_score: number; course: { title: string; subject: { name: string } | null } | null }

export type Status = 'present' | 'absent' | 'retard' | 'excuse';
export const STATUS: Record<Status, { label: string; short: string; tone: 'success' | 'danger' | 'warning' | 'info' }> = {
  present: { label: 'Présent', short: 'P', tone: 'success' },
  absent: { label: 'Absent', short: 'A', tone: 'danger' },
  retard: { label: 'En retard', short: 'R', tone: 'warning' },
  excuse: { label: 'Excusé', short: 'E', tone: 'info' },
};
export interface Mark { student_id: string; status: Status; note: string | null }
export interface Sheet { id: string; class_id: number; program_id: string | null; group_id: string | null; group?: { name: string } | null; course_id: string | null; day: string; label: string; marks: Mark[] }

export const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const on20 = (g: StudentGrade) => (Number(g.score) / Number(g.max_score)) * 20;
export const fmt20 = (v: number | null) => (v == null ? '—' : `${(Math.round(v * 10) / 10).toString().replace('.', ',')}/20`);
