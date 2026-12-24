import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { DraftQuestion } from './quiz';
import { fr, type Justified } from './stylo';

// Appels à l'Edge Function `ai` (Groq gratuit côté serveur, la clé n'est jamais dans le navigateur).
export type AiMode = 'tutor' | 'instructor';

/** Source citée par une réponse : leçon, support de cours ou document de la bibliothèque. */
export interface AiSource { n: number; source_id: string; kind: 'lesson' | 'material' | 'library' | 'video'; title: string; page: number | null; course_id: string | null; ref_id?: string }

export interface AiChatReply { answer: string; thread: string; sources: AiSource[]; grounded: boolean; remaining: number | null }

/** Fichiers dont l'assistant sait lire le texte. */
export const isReadable = (path: string | null) => /\.(pdf|pptx)$/i.test(path ?? '');

/** Lien vers le contenu cité. */
export const sourceLink = (s: AiSource) => s.kind === 'video' ? (s.ref_id ? `/videos/${s.ref_id}` : '/videos') : s.course_id ? `/cours/${s.course_id}` : s.kind === 'library' ? '/documents' : null;
export const SOURCE_KIND: Record<AiSource['kind'], string> = { lesson: 'Leçon', material: 'Support de cours', library: 'Document', video: 'Vidéo' };

export interface AiCorrection {
  note: number;
  appreciation: string;
  justification?: string;
  details?: { question: string; statut: string; points: string; commentaire: string }[];
  points_forts?: string[];
  a_retravailler?: string[];
  confiance?: string;
}

const MESSAGES: Record<string, string> = {
  login_required: 'Votre session a expiré : reconnectez-vous.',
  forbidden: 'L’assistant n’est pas disponible pour votre compte.',
  quota_reached: 'Vous avez utilisé toutes vos questions à l’assistant pour aujourd’hui. Revenez demain, ou posez la question à votre intervenant.',
  rate_limited: 'L’assistant est très demandé en ce moment. Réessayez dans une minute.',
  no_server_key: 'L’assistant n’est pas encore configuré (clé Groq manquante côté serveur).',
  message_too_long: 'Message trop long (2 000 caractères maximum).',
  no_readable_content: 'L’IA ne trouve rien à lire dans cette copie. Elle lit le texte, les photos (JPG, PNG, WebP) et les PDF qui contiennent du texte, pas les PDF scannés ni les fichiers Word.',
  not_found: 'Copie introuvable.',
  doc_not_found: 'Ce document est introuvable ou ne vous est pas accessible.',
  doc_not_indexed: 'Ce document est en cours de préparation pour l’assistant. Réessayez dans quelques minutes.',
  doc_unreadable: 'L’assistant ne peut pas lire ce document (seuls les leçons, les PDF et les PowerPoint .pptx contenant du texte sont lus).',
  content_too_short: 'Ce contenu est trop court pour en tirer un quiz (quelques paragraphes au moins).',
  bad_json: 'L’assistant n’a pas réussi à préparer ce quiz. Réessayez, ou écrivez les questions vous-même.',
  no_embeddings: 'La recherche dans les cours n’est pas disponible sur ce serveur.',
};

async function invoke<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('ai', { body });
  if (error) {
    let code = '';
    if (error instanceof FunctionsHttpError) code = (await error.context.json().catch(() => ({})))?.code ?? '';
    throw new Error(MESSAGES[code] ?? 'L’assistant est indisponible pour le moment. Réessayez plus tard.');
  }
  return data as T;
}

export const askAi = (mode: AiMode, message: string, ctx: { courseId?: string; assignmentId?: string; doc?: string; strict?: boolean } = {}) =>
  invoke<AiChatReply>({ mode, message, course_id: ctx.courseId, assignment_id: ctx.assignmentId, doc: ctx.doc, strict: ctx.strict });

export interface IndexResult { indexed: number; skipped: number; errors: number; left: number }

let indexing: Promise<IndexResult> | null = null;

/** Prépare les nouveaux contenus pour l'assistant (leçons, PDF). Le serveur ne fait qu'une petite étape
 *  par appel : on le rappelle jusqu'à ce que tout soit prêt. Une seule boucle à la fois par onglet.
 *  `retry` (admin) : reprend d'abord les contenus en erreur et les PowerPoint jamais lus. */
export function indexContent(onProgress?: (r: IndexResult) => void, retry = false): Promise<IndexResult> {
  indexing ??= indexLoop(onProgress, retry).finally(() => { indexing = null; });
  return indexing;
}

async function indexLoop(onProgress?: (r: IndexResult) => void, retry = false): Promise<IndexResult> {
  const total: IndexResult = { indexed: 0, skipped: 0, errors: 0, left: 0 };
  let failures = 0;
  for (let step = 0; step < 3000; step++) {
    try {
      const r = await invoke<IndexResult & { worked: boolean }>({ mode: 'index', retry });
      failures = 0; retry = false;
      total.indexed += r.indexed; total.skipped += r.skipped; total.errors += r.errors; total.left = r.left;
      onProgress?.({ ...total });
      if (!r.worked || !r.left) break;
    } catch (e) {
      // Une étape coupée par le serveur n'empêche pas de continuer avec les autres documents
      if (++failures >= 4) throw e;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
  return total;
}

/** Après un dépôt ou une modification : indexation en arrière-plan, sans bloquer ni afficher d'erreur. */
export const indexSoon = () => { void indexContent().catch(() => {}); };

export const preCorrect = (submissionId: string) =>
  invoke<{ result: AiCorrection; skipped_files: number; partial_files?: number; remaining: number }>({ mode: 'correct', submission_id: submissionId });

/** Propose des questions à partir d'une leçon ou d'un support. Rien n'est enregistré : l'intervenant relit et publie. */
export const draftQuiz = (doc: string, count: number) =>
  invoke<{ questions: DraftQuestion[]; remaining: number }>({ mode: 'quiz', doc, count });

/** Début de la ligne qui annonce la note expliquée dans les commentaires. */
export const WHY = 'Pourquoi cette note :';

/** Met en forme la pré-correction en texte pour le champ « Commentaires ». */
export function correctionText(c: AiCorrection, j: Justified, max: number): string {
  const icon: Record<string, string> = { juste: '✅', partiel: '🟠', faux: '❌', absent: '⬜' };
  const parts = [c.appreciation?.trim()];
  const why = [
    j.total && j.note !== null ? `${WHY} ${fr(j.note)}/${fr(max)}` : 'Détail de la correction :',
    c.justification?.trim(),
    ...(c.details ?? []).map((d) => `${icon[d.statut] ?? '•'} ${d.question} (${d.points}) : ${d.commentaire}`),
    j.total && `Total : ${j.total}`,
  ].filter(Boolean);
  if (why.length > 1) parts.push(why.join('\n'));
  if (c.points_forts?.length) parts.push('Points forts : ' + c.points_forts.join(' ; '));
  if (c.a_retravailler?.length) parts.push('À retravailler : ' + c.a_retravailler.join(' ; '));
  return plainText(parts.filter(Boolean).join('\n\n'));
}

/** Les modèles glissent parfois du LaTeX malgré la consigne : on le rend lisible en texte simple. */
export function cleanMath(s: string): string {
  let t = s.replace(/\\\[|\\\]|\\\(|\\\)|\$\$?/g, '');
  for (let i = 0; i < 3; i++) t = t.replace(/\\[dt]?frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)').replace(/\(([\w.,]+)\)\/\(([\w.,]+)\)/g, '$1/$2');
  return t
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)').replace(/\\times/g, '×').replace(/\\div/g, '÷').replace(/\\cdot/g, '·')
    .replace(/\\(leq?|le)\b/g, '≤').replace(/\\(geq?|ge)\b/g, '≥').replace(/\\neq?\b/g, '≠').replace(/\\approx/g, '≈')
    .replace(/\\pi\b/g, 'π').replace(/\\infty/g, '∞').replace(/\\text\{([^{}]*)\}/g, '$1').replace(/\\(left|right|,|;|!|quad)/g, ' ')
    .replace(/\^\{?2\}?/g, '²').replace(/\^\{?3\}?/g, '³').replace(/\\%/g, '%');
}

/** Version texte brut (sans Markdown) pour un champ de saisie. */
export const plainText = (s: string) => cleanMath(s).replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,6}\s*/gm, '').replace(/^\s*---+\s*$/gm, '');
