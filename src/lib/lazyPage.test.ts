import { describe, expect, it } from 'vitest';
import { mayReload } from './lazyPage';

describe('rechargement après une mise à jour du site', () => {
  const now = 1_800_000_000_000;
  it('recharge la première fois', () => expect(mayReload(null, now, true)).toBe(true));
  it('ne recharge pas en boucle', () => expect(mayReload(String(now - 5_000), now, true)).toBe(false));
  it('recharge de nouveau à la mise à jour suivante', () => expect(mayReload(String(now - 3_600_000), now, true)).toBe(true));
  it('ne recharge pas hors connexion', () => expect(mayReload(null, now, false)).toBe(false));
  it('ignore une valeur illisible', () => expect(mayReload('abc', now, true)).toBe(true));
});
