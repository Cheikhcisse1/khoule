import { describe, expect, it } from 'vitest';
import { justify, readPoints } from './stylo';

const d = (...points: string[]) => points.map((p) => ({ points: p }));

describe('justification de la note', () => {
  it('lit les points écrits de plusieurs façons', () => {
    expect(readPoints('3,5/4')).toEqual([3.5, 4]);
    expect(readPoints(' 3.5 / 4 pts')).toEqual([3.5, 4]);
    for (const bad of ['5/4', '-1/4', 'x/y', '', null, '3']) expect(readPoints(bad)).toBeNull();
  });
  it('explique la note par la somme des points', () => {
    expect(justify({ note: 13.5, details: d('4/4', '3,5/6', '6/10') }, 20)).toEqual({ note: 13.5, total: '4 + 3,5 + 6 = 13,5/20', warning: null });
    expect(justify({ note: 14, details: d('14/20') }, 20).total).toBe('14/20');
  });
  it('corrige une addition fausse et le signale', () => {
    const j = justify({ note: 17, details: d('4/10', '8/10') }, 20);
    expect(j.note).toBe(12);
    expect(j.warning).toContain('17/20');
  });
  it('arrondit au demi-point en le disant', () => {
    expect(justify({ note: 6.5, details: d('2,25/5', '4/5') }, 10)).toEqual({ note: 6.5, total: '2,25 + 4 = 6,25/10, arrondi à 6,5/10', warning: null });
  });
  it('ne prétend pas justifier quand le détail ne tient pas', () => {
    for (const details of [undefined, [], d('4/5'), d('4/10', 'bien')]) {
      const j = justify({ note: 12, details }, 20);
      expect(j).toMatchObject({ note: 12, total: null });
      expect(j.warning).toBeTruthy();
    }
    expect(justify({ note: Number('x'), details: [] }, 20).note).toBeNull();
  });
});
