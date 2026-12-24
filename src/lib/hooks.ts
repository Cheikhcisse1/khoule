import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { must, supabase } from './supabase';
import type { SchoolClass, Subject } from './types';

/** Charge des données asynchrones avec états loading / error et rechargement manuel. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  // Deux chargements peuvent se croiser (filtre changé pendant une lecture) : seule la réponse du dernier compte
  const last = useRef(0);

  const reload = useCallback(async () => {
    const mine = ++last.current;
    setLoading(true);
    setError(null);
    try {
      const result = await fnRef.current();
      if (mine === last.current) setData(result);
    } catch (e) {
      if (mine === last.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (mine === last.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, loading, reload, setData };
}

/**
 * Fil de messages : quand des messages plus anciens s'ajoutent en haut, garde sous les yeux ceux que l'on lisait.
 * À poser sur l'élément qui défile ; `thread` change quand on ouvre une autre conversation.
 */
export function useKeepPlace(firstId: string | undefined, thread: string | null) {
  const box = useRef<HTMLDivElement>(null);
  const prev = useRef<{ firstId?: string; thread: string | null; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const p = prev.current;
    if (p?.firstId && firstId && p.firstId !== firstId && p.thread === thread) el.scrollTop += el.scrollHeight - p.height;
    prev.current = { firstId, thread, height: el.scrollHeight };
  });
  return box;
}

/** Formulaires qui s'enregistrent chacun de leur côté : sait si l'un d'eux a des changements non enregistrés. À poser sur l'élément qui l'entoure. */
export function useUnsaved() {
  const [dirty, setDirty] = useState(false);
  return { dirty, props: { onChange: () => setDirty(true), onSubmit: () => setDirty(false) } };
}

// Référentiels (classes, matières, programme) : chargés une fois puis mis en cache
let refCache: Promise<RefData> | null = null;

export interface RefData {
  classes: SchoolClass[];
  subjects: Subject[];
  classSubjects: { class_id: number; subject_id: number }[];
}

export function loadRefData(force = false): Promise<RefData> {
  if (!refCache || force) {
    refCache = (async () => {
      const [classes, subjects, classSubjects] = await Promise.all([
        supabase.from('classes').select('*').order('sort_order').then(must),
        supabase.from('subjects').select('*').order('name').then(must),
        supabase.from('class_subjects').select('class_id, subject_id').then(must),
      ]);
      return { classes, subjects, classSubjects } as RefData;
    })();
    refCache.catch(() => (refCache = null));
  }
  return refCache;
}

export function useRefData() {
  return useLoad(() => loadRefData(), []);
}
