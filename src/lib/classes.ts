import { fetchAll, must, supabase } from './supabase';
import type { ClassGroup, SchoolYear } from './types';

// Années scolaires et classes d'établissement. Facultatif : sans classe créée, l'école fonctionne par niveau comme avant.
// Les droits et les règles sont dans la base (staff_covers, class_group_assign, class_group_remove).

export async function fetchYears(): Promise<SchoolYear[]> {
  return must(await supabase.from('school_years').select('*').order('starts_on', { ascending: false })) as SchoolYear[];
}

/** Classes d'un établissement pour l'année en cours : listes déroulantes de l'appel et des cours. */
export async function fetchCurrentGroups(schoolId: string | null): Promise<ClassGroup[]> {
  if (!schoolId) return [];
  return must(await supabase.from('class_groups').select('*, year:school_years!inner(is_current)')
    .eq('school_id', schoolId).eq('year.is_current', true).order('name')) as unknown as ClassGroup[];
}

export interface Member { id: number; group_id: string; student_id: string; joined_at: string; left_at: string | null }
export async function fetchMembers(schoolId: string, yearId: number): Promise<Member[]> {
  return fetchAll<Member>((from, to) => supabase.from('class_group_members')
    .select('id, group_id, student_id, joined_at, left_at, class_groups!inner(school_id)')
    .eq('year_id', yearId).eq('class_groups.school_id', schoolId).order('id').range(from, to));
}

/** Une année passée se consulte ; elle ne se modifie plus. */
export const isPastYear = (y: SchoolYear, today: string) => !y.is_current && y.ends_on < today;

/**
 * Élèves d'une classe. Année passée : ceux qui y étaient encore à la fin, même s'ils ont changé de niveau depuis
 * (la base note alors leur départ à la date du changement).
 */
export const membersOf = (members: Member[], groupId: string, year: SchoolYear, past: boolean) =>
  members.filter((m) => m.group_id === groupId && (!m.left_at || (past && m.left_at.slice(0, 10) > year.ends_on)));

/** Année proposée à la création : celle qui suit la dernière, sinon celle d'aujourd'hui (rentrée en octobre, fin en juillet). */
export function nextYear(years: Pick<SchoolYear, 'label'>[], today: Date): { label: string; starts_on: string; ends_on: string } {
  const last = Math.max(...years.map((y) => Number(y.label.slice(0, 4))), 0);
  const first = last ? last + 1 : today.getMonth() >= 7 ? today.getFullYear() : today.getFullYear() - 1;
  return { label: `${first}-${first + 1}`, starts_on: `${first}-10-01`, ends_on: `${first + 1}-07-31` };
}
