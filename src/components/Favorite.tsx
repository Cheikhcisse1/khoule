import { useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../auth/AuthProvider';
import { must, supabase } from '../lib/supabase';
import { Icon } from './Icon';
import { useAction } from './ui';

export type FavoriteKind = 'course' | 'lesson' | 'material' | 'library' | 'quiz' | 'video';

// Liste partagée par toutes les étoiles de la page : une seule requête, pas une par ligne.
let owner = '';
let current: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();
const set = (next: ReadonlySet<string>) => { current = next; listeners.forEach((l) => l()); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

function load(userId: string) {
  if (owner === userId) return;
  owner = userId;
  set(new Set());
  void supabase.from('favorites').select('kind, ref_id').then(({ data }) => {
    if (owner !== userId) return;
    if (data) set(new Set(data.map((f) => `${f.kind}:${f.ref_id}`)));
    else owner = '';   // échec réseau : nouvel essai au prochain affichage
  });
}

/** Étoile « Ajouter à mes favoris ». Les favoris ne sont visibles que de leur propriétaire. */
export function FavoriteButton({ kind, id, title, withLabel, onChange }:
  { kind: FavoriteKind; id: string; title: string; withLabel?: boolean; onChange?: () => void }) {
  const { profile } = useAuth();
  const favorites = useSyncExternalStore(subscribe, () => current);
  const { busy, run } = useAction();
  const key = `${kind}:${id}`;
  const on = favorites.has(key);
  useEffect(() => { if (profile) load(profile.id); }, [profile]);

  const toggle = () => run(async () => {
    if (on) must(await supabase.from('favorites').delete().eq('kind', kind).eq('ref_id', id));
    else must(await supabase.from('favorites').upsert({ kind, ref_id: id }, { onConflict: 'user_id,kind,ref_id', ignoreDuplicates: true }));
    const next = new Set(current);
    if (on) next.delete(key); else next.add(key);
    set(next);
    onChange?.();
  }, on ? 'Retiré de vos favoris.' : 'Ajouté à vos favoris.');

  const label = on ? 'Retirer des favoris' : 'Ajouter aux favoris';
  return (
    <button type="button" className={`btn btn-ghost fav ${on ? 'on' : ''}`} disabled={busy} aria-pressed={on}
      aria-label={`${label} : ${title}`} title={label} onClick={() => void toggle()}>
      <Icon name="star" filled={on} />{withLabel && (on ? ' Favori' : ' Favoris')}
    </button>
  );
}
