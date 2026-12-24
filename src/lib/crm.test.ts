import { describe, expect, it } from 'vitest';
import { JOURNAL_GROUPS, PEOPLE_KINDS, describeEntry, readFilters, writeFilters } from './crm';
import migration from '../../supabase/migrations/20261224000030_roles_journal.sql?raw';

const entry = (action: string, details: Record<string, unknown> = {}, course: string | null = null) => describeEntry({ action, details, course });

describe('filtres de la liste dans l’adresse', () => {
  it('garde tous les filtres d’un aller-retour', () => {
    const f = { kind: 'etudiants', q: 'Ndèye Guèye', status: 'pending', class_id: '12', school_id: 'abc', sort: 'name', page: 3 } as const;
    expect(readFilters(new URLSearchParams(writeFilters({ ...f })))).toEqual(f);
  });
  it('laisse l’adresse vide pour la liste par défaut', () => {
    expect(writeFilters(readFilters(new URLSearchParams()))).toEqual({});
  });
  it('ignore une adresse modifiée à la main', () => {
    const f = readFilters(new URLSearchParams('type=pirate&statut=x&tri=1&page=-4&classe=1;drop'));
    expect(f).toMatchObject({ kind: 'eleves', status: '', sort: 'recent', page: 1, class_id: '' });
    expect(readFilters(new URLSearchParams('type=toString')).kind).toBe('eleves');
  });
  it('propose les six catégories de l’ancienne page', () => {
    expect(Object.keys(PEOPLE_KINDS)).toHaveLength(6);
  });
});

describe('journal', () => {
  // Toute opération que la base sait écrire a une phrase et une catégorie : sinon l'écran afficherait un code
  const actions = [...new Set([...migration.matchAll(/'((?:role|status|account|platform|staff|guardian|grade|course|person|backup)\.[a-z_]+)'/g)].map((m) => m[1])), 'person.open'];
  it('connaît toutes les opérations écrites par la base', () => {
    expect(actions.length).toBeGreaterThan(15);
    for (const a of actions) {
      expect(entry(a), a).not.toBe(a);
      expect(JOURNAL_GROUPS, a).toHaveProperty(a.split('.')[0]);
    }
  });
  it('traduit les valeurs', () => {
    expect(entry('role.change', { from: 'instructor', to: 'admin' })).toBe('Rôle changé : Intervenant → Administrateur');
    expect(entry('status.change', { from: 'pending', to: 'active' })).toBe('Statut changé : En attente → Actif');
    expect(entry('guardian.update', { fields: ['phone', 'consent'] })).toBe('Responsable légal modifié : téléphone, accord');
    expect(entry('grade.update', {}, 'Les fractions')).toBe('Note modifiée · Les fractions');
  });
  it('supporte une ligne incomplète ou inconnue', () => {
    expect(entry('guardian.update')).toBe('Responsable légal modifié : ');
    expect(entry('futur.action')).toBe('futur.action');
  });
});
