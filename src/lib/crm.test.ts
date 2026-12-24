import { note, note20, ruleText, trend } from './progress';
import { describe, expect, it } from 'vitest';
import { JOURNAL_GROUPS, PEOPLE_KINDS, describeEntry, readFilters, writeFilters } from './crm';
import { describeReview, missingText, readEnrollmentFilters, statusLabel, writeEnrollmentFilters } from './enrollments';
import { isPastYear, membersOf, nextYear } from './classes';
import { percent, readPeriod, ticks } from './dashboard';
import parents from '../../supabase/migrations/20261225000036_parents.sql?raw';
import automatisations from '../../supabase/migrations/20261225000037_automatisations_ia.sql?raw';
import { RULES, RULE_KEYS, groupDays } from './automations';
import { cleanCode, isCode, redeemMessage } from './family';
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
  it('propose les six catégories de l’ancienne page, et les parents', () => {
    expect(Object.keys(PEOPLE_KINDS)).toHaveLength(7);
  });
});

describe('journal', () => {
  // Toute opération que la base sait écrire a une phrase et une catégorie : sinon l'écran afficherait un code
  const actions = [...new Set([...(migration + parents + automatisations).matchAll(/'((?:parent|automation|role|status|account|platform|staff|guardian|grade|course|person|backup)\.[a-z_]+)'/g)].map((m) => m[1])), 'person.open',
    // Écrites par le déclencheur audit_review, qui assemble le nom
    'review.to_check', 'review.rejected', 'review.approved'];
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

describe('inscriptions', () => {
  it('garde les filtres dans l’adresse et ignore une adresse modifiée', () => {
    const f = { state: 'to_check', kind: 'eleves', class_id: '7', school_id: 'abc', incomplete: true, q: 'Awa', page: 2 } as const;
    expect(readEnrollmentFilters(new URLSearchParams(writeEnrollmentFilters({ ...f })))).toEqual(f);
    expect(writeEnrollmentFilters(readEnrollmentFilters(new URLSearchParams('etat=pirate&type=toString&page=0')))).toEqual({});
  });
  it('nomme les décisions et les états', () => {
    expect(describeReview({ decision: 'rejected', scope: 'school' })).toBe('Refus par l’établissement');
    expect(describeReview({ decision: 'approved', scope: 'application' })).toBe('Validation de la candidature');
    expect(describeReview({ decision: 'to_check', scope: 'application' })).toBe('Précision demandée');
    expect(statusLabel('pending', 'to_check')).toBe('À vérifier');
    expect(statusLabel('active', null)).toBe('Actif');
    expect(missingText(['class'])).toBe('la classe');
    expect(missingText(['class', 'guardian', 'consent'])).toBe('la classe, le contact du responsable légal et l’accord du responsable légal');
  });
});

describe('années et classes', () => {
  const year = { id: 1, label: '2025-2026', starts_on: '2025-10-01', ends_on: '2026-07-31', is_current: false };
  it('propose l’année suivante', () => {
    expect(nextYear([], new Date(2026, 11, 24)).label).toBe('2026-2027');
    expect(nextYear([], new Date(2026, 2, 1)).label).toBe('2025-2026');
    expect(nextYear([year], new Date(2026, 11, 24))).toEqual({ label: '2026-2027', starts_on: '2026-10-01', ends_on: '2027-07-31' });
  });
  it('garde les effectifs d’une année passée', () => {
    const m = (student_id: string, left_at: string | null) => ({ id: 1, group_id: 'g', student_id, joined_at: '', left_at });
    const all = [m('reste', null), m('passé en 5e', '2026-10-02T08:00:00Z'), m('parti en mars', '2026-03-10T08:00:00Z')];
    expect(isPastYear(year, '2026-12-24')).toBe(true);
    expect(membersOf(all, 'g', year, true).map((x) => x.student_id)).toEqual(['reste', 'passé en 5e']);
    expect(membersOf(all, 'g', year, false).map((x) => x.student_id)).toEqual(['reste']);
  });
});

describe('tableau de bord', () => {
  const today = '2026-12-24';
  it('compte aujourd’hui dans la période', () => {
    expect(readPeriod(new URLSearchParams(), today)).toEqual({ from: '2026-11-25', to: today, preset: '30' });
    expect(readPeriod(new URLSearchParams('periode=7'), today).from).toBe('2026-12-18');
  });
  it('refuse les dates impossibles', () => {
    expect(readPeriod(new URLSearchParams('du=2026-01-01&au=2026-02-01'), today)).toEqual({ from: '2026-01-01', to: '2026-02-01', preset: '' });
    for (const q of ['du=2026-02-01&au=2026-01-01', 'du=2026-02-30&au=2026-03-01', 'du=2020-01-01&au=2026-01-01', 'du=2026-12-01&au=2027-01-01', 'periode=5'])
      expect(readPeriod(new URLSearchParams(q), today).preset, q).toBe('30');
  });
  it('n’invente pas de pourcentage', () => {
    expect(percent(0, 0)).toBeNull();
    expect(percent(1, 3)).toBe('33 %');
  });
  it('gradue avec des nombres ronds', () => {
    expect(ticks(0)).toEqual([0, 1]);
    expect(ticks(3)).toEqual([0, 1, 2, 3]);
    expect(ticks(87)).toEqual([0, 50, 100]);
    expect(ticks(10)).toEqual([0, 5, 10]);
  });
});

describe('suivi pédagogique', () => {
  it('écrit les notes à la française, sans zéro inutile', () => {
    expect(note(9.5)).toBe('9,5');
    expect(note(12)).toBe('12');
    expect(note20(null)).toBe('—');
    expect(ruleText({ min_works: 3, last_works: 5, threshold: 10 })).toMatch(/3 travaux.*10\/20.*5 derniers/);
  });
  it('ne parle de tendance que s’il y a de quoi comparer', () => {
    const five = [1, 2, 3, 4, 5];
    expect(trend({ works: 5, average: 8, recent: 12, last_notes: five })).toBeNull();
    expect(trend({ works: 9, average: 8, recent: 12, last_notes: five })).toBe('up');
    expect(trend({ works: 9, average: 12, recent: 10.5, last_notes: five })).toBe('down');
    expect(trend({ works: 9, average: 12, recent: 11.5, last_notes: five })).toBeNull();
    expect(trend({ works: 0, average: null, recent: null, last_notes: [] })).toBeNull();
  });
});

describe('parents', () => {
  it('accepte un code recopié à la main', () => {
    expect(cleanCode(' abcde-fghjk ')).toBe('ABCDEFGHJK');
    expect(isCode('abcde fghjk')).toBe(true);
    expect(isCode('ABCDE')).toBe(false);
  });
  it('explique chaque réponse', () => {
    expect(redeemMessage({ ok: true, status: 'awaiting_student' })).toMatch(/étudiant doit l’accepter/);
    expect(redeemMessage({ ok: false, reason: 'too_many' })).toMatch(/une heure/);
    expect(redeemMessage({ ok: false, reason: 'invalid' })).toMatch(/7 jours/);
  });
});

describe('automatisations', () => {
  it('affiche exactement les règles de la base', () => {
    const inBase = automatisations.slice(automatisations.indexOf('insert into public.automation_rules')).split(';')[0].match(/\('([a-z_]+)'/g)!.map((m) => m.slice(2, -1));
    expect([...RULE_KEYS].sort()).toEqual(inBase.sort());
  });
  it('propose des réglages possibles', () => {
    for (const f of RULE_KEYS.flatMap((k) => RULES[k].fields)) expect(f.min, f.label).toBeLessThan(f.max);
  });
  it('regroupe les jours sans en perdre', () => {
    const days = (n: number) => Array.from({ length: n }, (_, i) => ({ start: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10), student: 1, staff: null }));
    expect(groupDays(days(7)).points).toHaveLength(7);
    const weeks = groupDays(days(90));
    expect(weeks.step).toBe('week');
    expect(weeks.points[0].start).toBe('2026-08-31');   // le lundi de cette semaine
    expect(weeks.points.reduce((a, p) => a + p.value, 0)).toBe(90);
    expect(groupDays(days(365)).points.map((p) => p.start).slice(0, 2)).toEqual(['2026-09-01', '2026-10-01']);
  });
});
