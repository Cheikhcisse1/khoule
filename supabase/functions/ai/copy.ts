// Copies rendues en PDF : seul le texte est lu (jamais le fichier transmis au service d'IA).
import { pdfPages } from './rag.ts';

const MAX_PDF = 10_000_000;
const READ_MS = 600;     // calcul pour l'ensemble des PDF d'une copie (Supabase coupe vers 2 s)
const MIN_LETTERS = 6;   // en dessous, la page est tenue pour vide ou scannée

// Mention ajoutée par les applications de numérisation : ce n'est pas la réponse de l'élève
const SCANNER = /(?:scann?(?:ed|é|er)|numérisé)\s+(?:with|by|avec|par)\s+\S+(?:\s+scanner)?|camscanner/giu;

export interface PdfCopy { text: string; read: number; partial: number }

/** Texte utile d'une page, vide si elle ne contient qu'une image. */
export function pageText(raw: string): string {
  const t = raw.replace(SCANNER, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  return (t.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < MIN_LETTERS ? '' : t;
}

/** Lit les PDF d'une copie, dans la limite de `room` caractères. Un PDF scanné ou abîmé n'est pas compté comme lu ;
 *  un PDF lu en partie est signalé à l'IA (pour ne pas noter 0 ce qu'elle n'a pas vu) et à l'intervenant. */
export async function readPdfs(files: Blob[], room: number, clean: (s: string) => string): Promise<PdfCopy> {
  const started = performance.now();
  const out: PdfCopy = { text: '', read: 0, partial: 0 };
  for (const f of files) {
    if (f.size > MAX_PDF) continue;
    const left = room - out.text.length;
    if (left < 200) break;
    try {
      const { pages, next } = await pdfPages(new Uint8Array(await f.arrayBuffer()), 1, READ_MS - (performance.now() - started));
      const texts = pages.map((p) => pageText(p.text));
      const full = clean(texts.filter(Boolean).join('\n\n'));
      if (!full) continue;
      const partial = next !== null || full.length > left || texts.some((t) => !t);
      out.text += `\n\n[Fichier PDF]\n${full.slice(0, left)}`;
      if (partial) out.text += '\n[Une partie de ce PDF n’a pas pu être lue]';
      out.read++;
      if (partial) out.partial++;
    } catch (e) { console.error('pdf', e instanceof Error ? e.name : 'illisible'); }
  }
  out.text = out.text.trim();
  return out;
}
