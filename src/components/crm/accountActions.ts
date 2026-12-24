import { must, supabase, translateError } from '../../lib/supabase';
import { useAction, useToast } from '../ui';
import type { Decision } from '../../lib/enrollments';
import type { PlatformLevel } from '../../lib/crm';
import type { ProfileStatus, Role } from '../../lib/types';

export interface Account { id: string; role: Role; status: ProfileStatus; first_name: string; last_name: string }

/** Actions sur un compte, communes à la liste et à la fiche. */
export function useAccountActions(reload: () => Promise<unknown>) {
  const { busy, run } = useAction();
  const toast = useToast();

  /** Toute décision passe par la base, qui l'applique, l'inscrit à l'historique et prévient la personne. */
  const decide = (u: Account, decision: Decision, reason?: string) => run(async () => {
    const status = must(await supabase.rpc('review_account', { p_user: u.id, p_decision: decision, p_reason: reason ?? null })) as ProfileStatus;
    toast(decision === 'approved' ? (u.role === 'instructor' ? `${u.first_name} est maintenant intervenant. Pensez à l’affecter.` : `${u.first_name} peut maintenant accéder aux cours.`)
      : decision === 'reactivated' ? (status === 'pending' ? 'Compte réactivé. Il attend toujours d’être validé.' : 'Compte réactivé.')
      : decision === 'to_check' ? `Demande envoyée à ${u.first_name}.`
      : decision === 'rejected' ? `Refus enregistré. ${u.first_name} est prévenu(e).` : 'Compte suspendu.');
    await reload();
  });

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

  return { busy, decide, remove, setLevel };
}
