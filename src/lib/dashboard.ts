import { must, supabase } from './supabase';

// Indicateurs du tableau de bord. Tous les chiffres viennent de crm_dashboard (base) ; ici, on ne fait que choisir la période et les écrire.

export interface Point { start: string; value: number }
export interface Dashboard {
  eleves: number; etudiants: number;
  new_accounts: { total: number; eleves: number; etudiants: number; intervenants: number };
  enrolled: number; active: number;
  progression: number | null; progression_base: number;
  work: { lessons: number; submissions: number; quizzes: number };
  teaching: { courses: number; sessions: number; corrected: number; correction_days: number | null };
  reviews: { pending: number; to_check: number };
  accounts_by_month: Point[]; active_by_week: Point[];
  by_level: { label: string; value: number }[]; by_school: { label: string; value: number }[];
}
export interface Period { from: string; to: string }

export const PRESETS: Record<string, string> = { '7': '7 derniers jours', '30': '30 derniers jours', '90': '90 derniers jours', '365': '12 derniers mois' };
const MAX_DAYS = 1100;   // même limite que la base

const day = (d: Date) => d.toISOString().slice(0, 10);
const isDay = (v: string | null): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && day(new Date(v)) === v;
export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
/** « 30 derniers jours » : aujourd'hui compris. Les dates sont en temps universel, l'heure du Sénégal. */
export function presetPeriod(days: number, today: string): Period {
  return { from: day(new Date(Date.parse(today) - (days - 1) * 86_400_000)), to: today };
}

/** Période lue dans l'adresse : une durée toute prête, ou deux dates. Tout ce qui est faux revient à 30 jours. */
export function readPeriod(p: URLSearchParams, today: string): Period & { preset: string } {
  const from = p.get('du'); const to = p.get('au');
  if (isDay(from) && isDay(to) && from <= to && to <= today && daysBetween(from, to) <= MAX_DAYS) return { from, to, preset: '' };
  const preset = Object.keys(PRESETS).includes(p.get('periode') ?? '') ? p.get('periode')! : '30';
  return { ...presetPeriod(Number(preset), today), preset };
}

export async function fetchDashboard(p: Period): Promise<Dashboard> {
  return must(await supabase.rpc('crm_dashboard', { p_from: p.from, p_to: p.to })) as Dashboard;
}

/** Sans rien à diviser, pas de pourcentage : on n'affiche jamais 0 % à la place de « aucune donnée ». */
export const percent = (n: number, total: number): string | null => (total > 0 ? `${Math.round((n / total) * 100)} %` : null);
export const frNumber = (n: number) => n.toLocaleString('fr-FR');

/** Graduations rondes d'un axe de nombres entiers : 0, 1, 2 ou 0, 20, 40… (quatre intervalles au plus). */
export function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4;
  const pow = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw && Number.isInteger(s)) ?? 1);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}
