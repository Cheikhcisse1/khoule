// Types et libellés des quiz. La correction est faite par la base (submit_quiz) :
// les bonnes réponses n'arrivent jamais dans le navigateur de l'élève avant qu'il ait répondu.
export type QuizKind = 'choice' | 'truefalse' | 'short';
export type QuizCorrect = number[] | boolean | string[];
export type QuizGiven = number[] | boolean | string;

export interface Quiz {
  id: string; course_id: string; lesson_id: string | null; title: string; description: string | null;
  published: boolean; max_attempts: number | null; show_answers: boolean; created_at: string;
}

export interface QuizQuestion {
  id: string; quiz_id: string; position: number; kind: QuizKind; prompt: string; choices: string[]; multiple: boolean; points: number;
}

export interface QuizAttempt { id: string; quiz_id: string; attempt_no: number; score: number; max_score: number; submitted_at: string }

export interface ReviewQuestion {
  id: string; kind: QuizKind; prompt: string; choices: string[]; points: number;
  given: QuizGiven | null; ok: boolean; correct?: QuizCorrect; explanation?: string | null;
}

export interface QuizReview {
  id: string; quiz_id: string; attempt_no: number; score: number; max_score: number; submitted_at: string;
  revealed: boolean; questions: ReviewQuestion[];
}

/** Question en cours d'écriture par l'intervenant (ou proposée par l'IA). */
export interface DraftQuestion {
  id?: string; kind: QuizKind; prompt: string; choices: string[]; correct: QuizCorrect; explanation: string; points: number;
}

export const QUIZ_KIND: Record<QuizKind, string> = {
  choice: 'Choix multiple (QCM)', truefalse: 'Vrai ou faux', short: 'Réponse courte',
};

export const emptyQuestion = (kind: QuizKind): DraftQuestion => ({
  kind, prompt: '', explanation: '', points: 1,
  choices: kind === 'choice' ? ['', '', ''] : [],
  correct: kind === 'choice' ? [] : kind === 'truefalse' ? true : [],
});

/** 7 sur 10 → « 14/20 » ; nombres à la française. */
export const on20 = (score: number, max: number) =>
  `${(Math.round((Number(score) / Number(max)) * 200) / 10).toLocaleString('fr-FR')}/20`;
export const pctOn20 = (pct: number | null) => (pct === null ? '—' : on20(Number(pct), 100));
export const fr = (n: number) => Number(n).toLocaleString('fr-FR');

/** Texte lisible d'une réponse donnée ou attendue. */
export function answerText(q: { kind: QuizKind; choices: string[] }, a: QuizGiven | QuizCorrect | null | undefined): string {
  if (a === null || a === undefined || a === '') return 'Sans réponse';
  if (typeof a === 'boolean') return a ? 'Vrai' : 'Faux';
  if (typeof a === 'string') return a;
  if (!a.length) return 'Sans réponse';
  return q.kind === 'choice' ? (a as number[]).map((i) => q.choices[i]).join(' ; ') : (a as string[]).join(' ou ');
}
