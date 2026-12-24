import { must, supabase } from './supabase';
import type { Period } from './dashboard';

// Suivi pédagogique. Les calculs et les droits sont dans la base (migration 35) : ici, on lit et on écrit les nombres à la française.
// Travail noté = devoir corrigé, ou quiz (meilleur essai). Une « difficulté » est recalculée à chaque lecture, jamais enregistrée.

export interface SubjectRow {
  subject_id: number; subject: string; color: string | null; courses: number; lessons_done: number; lessons_total: number;
  works: number; average: number | null; recent: number | null; last_notes: number[];
  /** Nul quand l'élève regarde ses propres résultats : le signal s'adresse aux adultes qui l'accompagnent. */
  difficulty: boolean | null;
}
export interface SupportRow {
  student_id: string; first_name: string; last_name: string; class: string | null; school: string | null;
  subject_id: number; subject: string; works: number; average: number; recent: number; last_notes: number[];
  courses: { id: string; title: string }[] | null;
}
export interface Rule { min_works: number; last_works: number; threshold: number }
export interface SupportPage { size: number; total: number; students: number; rule: Rule; rows: SupportRow[] }
export type SupportScope = 'teaching' | 'school' | 'all';
export interface SupportFilters { class_id: string; subject_id: string; school_id: string; page: number }
export const NO_FILTER: SupportFilters = { class_id: '', subject_id: '', school_id: '', page: 1 };

export interface ResultRow {
  class_id: number; class: string; subject_id: number; subject: string; learners: number; marked: number; works: number; masked: boolean;
  average: number | null; difficulties: number | null; lessons_done: number | null; lessons_total: number;
}
export interface Overview { min_group: number; rows: ResultRow[] }
export interface CourseMark { student_id: string; works: number; recent: number | null; last_notes: number[]; difficulty: boolean }
export interface Activity {
  courses: number; learners: number; lessons: number; sessions: number; corrected: number;
  correction_days: number | null; to_correct: number; oldest_days: number | null;
}
export interface Ranked { id: string; title: string; class: string; subject?: string; course?: string; course_id?: string; value: number }
export interface Ranking { courses: Ranked[]; lessons: Ranked[]; videos: Ranked[] }

export const fetchSubjects = async (student: string) => must(await supabase.rpc('student_subject_progress', { p_student: student })) as SubjectRow[];
export interface SupportContent { kind: 'quiz' | 'video' | 'document'; id: string; title: string; detail: string | null }
export const fetchContents = async (student: string, subject: number) =>
  must(await supabase.rpc('support_contents', { p_student: student, p_subject: subject })) as SupportContent[];
export const fetchCourseMarks = async (course: string) => must(await supabase.rpc('course_difficulties', { p_course: course })) as CourseMark[];
export const fetchOverview = async (school?: string) => must(await supabase.rpc('results_overview', { p_school: school ?? null })) as Overview;
export const fetchActivity = async (p: Period, instructor?: string) =>
  must(await supabase.rpc('teaching_activity', { p_from: p.from, p_to: p.to, p_instructor: instructor ?? null })) as Activity;
export const fetchRanking = async (p: Period) => must(await supabase.rpc('content_ranking', { p_from: p.from, p_to: p.to })) as Ranking;
export const fetchSupport = async (scope: SupportScope, f: SupportFilters) => must(await supabase.rpc('students_to_support', {
  p_scope: scope, p_school: f.school_id || null, p_class: f.class_id ? Number(f.class_id) : null,
  p_subject: f.subject_id ? Number(f.subject_id) : null, p_page: f.page,
})) as SupportPage;

/** Une décimale au plus, avec une virgule : 9.5 → « 9,5 », 12.0 → « 12 ». */
export const note = (v: number) => (Math.round(Number(v) * 10) / 10).toLocaleString('fr-FR');
export const note20 = (v: number | null) => (v == null ? '—' : `${note(v)}/20`);

/** Tendance : les derniers travaux comparés à tous. Il en faut plus que ceux de la moyenne récente, sinon les deux moyennes sont la même. */
export function trend(r: { works: number; average: number | null; recent: number | null; last_notes: number[] }): 'up' | 'down' | null {
  if (r.average == null || r.recent == null || r.works <= r.last_notes.length) return null;
  const gap = Number(r.recent) - Number(r.average);
  return gap >= 1 ? 'up' : gap <= -1 ? 'down' : null;
}

export const ruleText = (r: Rule) =>
  `Au moins ${r.min_works} travaux notés dans la matière, et moins de ${note(r.threshold)}/20 de moyenne sur les ${r.last_works} derniers. Un travail noté est un devoir corrigé ou un quiz (meilleur essai).`;
