import { must, supabase, translateError } from '../../lib/supabase';
import { useAction } from '../ui';
import type { PlatformLevel } from '../../lib/crm';
import type { ProfileStatus, Role } from '../../lib/types';

export interface Account { id: string; role: Role; status: ProfileStatus; first_name: string; last_name: string }

/** Actions sur un compte, communes à la liste et à la fiche. */
export function useAccountActions(reload: () => Promise<unknown>) {
  const { busy, run } = useAction();

  const review = (u: Account, decision: 'approved' | 'rejected', reason?: string) => run(async () => {
    must(await supabase.rpc('review_instructor', { p_instructor: u.id, p_decision: decision, p_reason: reason ?? null }));
    await reload();
  }, decision === 'approved' ? `${u.first_name} est maintenant intervenant. Pensez à l’affecter.` : 'Candidature refusée.');

  const setStatus = (u: Account, status: 'active' | 'suspended') => run(async () => {
    must(await supabase.from('profiles').update({ status }).eq('id', u.id));
    await reload();
  }, status === 'suspended' ? 'Compte suspendu.' : u.status === 'pending' ? `${u.first_name} peut maintenant accéder aux cours.` : 'Compte réactivé.');

  const remove = (u: Account, after: () => unknown = reload) => run(async () => {
    // La suppression du compte d'authentification nécessite la clé service : Edge Function sécurisée
    const { error } = await supabase.functions.invoke('admin-delete-user', { body: { user_id: u.id } });
    if (error) {
      const why = await (error.context as Response | undefined)?.json?.().catch(() => null) as { error?: string } | null | undefined;
      throw new Error(why?.error ? translateError(why.error) : 'Suppression impossible pour le moment. Vous pouvez suspendre le compte en attendant.');
    }
    await after();
  }, 'Compte supprimé définitivement.');

  const setLevel = (u: Account, level: PlatformLevel | null) => run(async () => {
    must(await supabase.rpc('set_platform_staff', { p_user: u.id, p_level: level }));
    await reload();
  }, level ? 'Titre donné.' : 'Titre retiré.');

  return { busy, review, setStatus, remove, setLevel };
}
