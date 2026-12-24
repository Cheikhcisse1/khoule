// Stylo Rouge : vérifie que la note proposée est bien celle que le détail des points justifie.
interface Marked { note: number; details?: { points: string }[] }

export interface Justified {
  /** Note proposée, au demi-point ; null si l'IA n'en a pas donné d'utilisable. */
  note: number | null;
  /** « 4 + 3,5 + 6 = 13,5/20 », ou null quand le détail ne permet pas de retrouver la note. */
  total: string | null;
  /** Ce que l'intervenant doit savoir avant de valider. */
  warning: string | null;
}

export const fr = (n: number) => String(Math.round(n * 100) / 100).replace('.', ',');

/** « 3,5/4 » → [3.5, 4] ; null si ce n'est pas un nombre de points possible. */
export function readPoints(s: unknown): [number, number] | null {
  const m = /^\s*(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(?:pts?|points?)?\s*$/i.exec(String(s ?? ''));
  if (!m) return null;
  const [got, of] = [m[1], m[2]].map((x) => Number(x.replace(',', '.')));
  return got <= of ? [got, of] : null;
}

/** La note retenue est la somme des points par question : les modèles d'IA se trompent parfois dans l'addition. */
export function justify(c: Marked, max: number): Justified {
  const half = (n: number) => Math.min(max, Math.max(0, Math.round(n * 2) / 2));
  const said = c.note === null || (c.note as unknown) === '' || Number.isNaN(Number(c.note)) ? null : half(Number(c.note));
  const points = Array.isArray(c.details) ? c.details.map((d) => readPoints(d?.points)) : [];
  if (!points.length) return { note: said, total: null, warning: 'L’IA n’a pas donné le détail des points : vérifiez la note vous-même.' };
  const known = points.filter((p): p is [number, number] => p !== null);
  const of = known.reduce((a, p) => a + p[1], 0);
  if (known.length < points.length || Math.abs(of - max) > 0.01) {
    return { note: said, total: null, warning: `Le détail des points ne correspond pas au barème sur ${fr(max)} : vérifiez la note vous-même.` };
  }
  const sum = known.reduce((a, p) => a + p[0], 0);
  const note = half(sum);
  const rounded = Math.abs(note - sum) > 0.01;
  return {
    note,
    total: `${known.map((p) => fr(p[0])).join(' + ')}${known.length > 1 || rounded ? ` = ${fr(sum)}` : ''}/${fr(max)}${rounded ? `, arrondi à ${fr(note)}/${fr(max)}` : ''}`,
    warning: said !== null && said !== note ? `L’IA annonçait ${fr(said)}/${fr(max)}, mais ses points par question donnent ${fr(note)}/${fr(max)} : c’est ce total qui est proposé.` : null,
  };
}
