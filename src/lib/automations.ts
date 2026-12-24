import { must, supabase } from './supabase';
import type { Period, Point } from './dashboard';

// Automatisations et usage de l'assistant. Les règles, leurs limites et leurs envois sont dans la base (migration 37).

export type RuleKey = 'inactive_student' | 'homework_due' | 'content_waiting' | 'repeated_difficulty' | 'weekly_report';
export interface AutomationRule { key: RuleKey; enabled: boolean; params: Record<string, number>; updated_at: string | null; updated_by: string | null }
export interface AutomationRun { id: number; rule_key: RuleKey; started_at: string; finished_at: string | null; notified: number; error: string | null }
export interface Automations { can_edit: boolean; rules: AutomationRule[]; runs: AutomationRun[] }

export interface RuleField { name: string; label: string; unit: string; min: number; max: number }
/** Mêmes limites que la base, qui les vérifie de toute façon. */
export const RULES: Record<RuleKey, { title: string; text: string; fields: RuleField[] }> = {
  inactive_student: {
    title: 'Élève sans activité',
    text: 'Rappelle ses cours à l’élève qui n’a rien fait depuis un moment. S’il ne revient pas, son enseignant est prévenu.',
    fields: [{ name: 'days', label: 'Rappel à l’élève après', unit: 'jours', min: 7, max: 90 }, { name: 'teacher_days', label: 'Puis à l’enseignant après', unit: 'jours de plus', min: 1, max: 30 }],
  },
  homework_due: {
    title: 'Devoir bientôt à rendre',
    text: 'Prévient l’élève qui n’a pas encore rendu un devoir. Une seule fois par devoir.',
    fields: [{ name: 'hours', label: 'Avant la date limite', unit: 'heures', min: 24, max: 168 }],
  },
  repeated_difficulty: {
    title: 'Résultats fragiles',
    text: 'Signale à l’enseignant ses élèves à accompagner, une fois par mois et par matière au plus. L’élève et ses parents ne reçoivent rien. Ces deux nombres servent aussi au signal « À accompagner » partout ailleurs, même si la règle est éteinte.',
    fields: [{ name: 'min_works', label: 'À partir de', unit: 'travaux notés', min: 3, max: 5 }, { name: 'threshold', label: 'Moyenne récente sous', unit: 'sur 20', min: 5, max: 12 }],
  },
  content_waiting: {
    title: 'Contenus en attente',
    text: 'Rappelle aux administrateurs les vidéos à valider et les signalements restés ouverts.',
    fields: [{ name: 'days', label: 'En attente depuis', unit: 'jours', min: 1, max: 30 }],
  },
  weekly_report: {
    title: 'Rapport de la semaine',
    text: 'Le lundi, un résumé en chiffres pour les administrateurs, et pour chaque direction celui de son établissement.',
    fields: [],
  },
};
export const RULE_KEYS = Object.keys(RULES) as RuleKey[];

export const fetchAutomations = async () => must(await supabase.rpc('crm_automations')) as Automations;
export const saveRule = async (key: RuleKey, enabled: boolean, params: Record<string, number>) => {
  must(await supabase.rpc('automation_set', { p_key: key, p_enabled: enabled, p_params: params }));
};
export const previewRule = async (key: RuleKey) => must(await supabase.rpc('automation_preview', { p_key: key })) as number;
export const runRule = async (key: RuleKey) => must(await supabase.rpc('automation_run_now', { p_key: key })) as number;

export const peopleText = (n: number, verb: string) => (n === 0 ? `Personne à ${verb} pour l’instant.` : `${n} personne${n > 1 ? 's' : ''} à ${verb}.`);

export interface AiUsage {
  calls: number; student_calls: number; staff_calls: number; peak_users: number;
  answers: { total: number; with_sources: number };
  days: { start: string; student: number | null; staff: number | null }[];
  documents: { status: string; sources: number; chunks: number }[];
}
export const fetchAiUsage = async (p: Period) => must(await supabase.rpc('crm_ai', { p_from: p.from, p_to: p.to })) as AiUsage;

export type Step = 'day' | 'week' | 'month';
/** Une colonne par jour, par semaine (à partir du lundi) ou par mois selon la durée : au-delà d'un mois, les jours sont illisibles. */
export function groupDays(days: AiUsage['days']): { step: Step; points: Point[] } {
  const step: Step = days.length <= 31 ? 'day' : days.length <= 120 ? 'week' : 'month';
  const sums = new Map<string, number>();
  for (const d of days) {
    const at = new Date(`${d.start}T00:00:00Z`);
    if (step === 'week') at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 6) % 7));
    if (step === 'month') at.setUTCDate(1);
    const key = at.toISOString().slice(0, 10);
    sums.set(key, (sums.get(key) ?? 0) + (d.student ?? 0) + (d.staff ?? 0));
  }
  return { step, points: [...sums].map(([start, value]) => ({ start, value })) };
}
