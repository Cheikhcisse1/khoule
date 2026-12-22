// Les couleurs de matière sont choisies librement par l'administration : certaines (orange, jaune…) sont trop
// claires pour du texte. On les assombrit juste ce qu'il faut, sans changer leur teinte.
const channel = (v: number) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const luminance = ([r, g, b]: number[]) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

/** Couleur lisible avec du blanc (texte blanc dessus, ou texte coloré sur fond clair). 4,5 = seuil WCAG AA. */
export function readable(hex: string, ratio = 4.5): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  let rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
  while (1.05 / (luminance(rgb) + 0.05) < ratio) rgb = rgb.map((v) => Math.floor(v * 0.96));
  return `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
