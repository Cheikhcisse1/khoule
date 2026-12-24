import { useEffect } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useRefData, useUnsaved } from '../../lib/hooks';
import { fetchMyReview } from '../../lib/enrollments';
import { IdentityForm, StudentProfileForm } from '../../components/ProfileForms';
import { Button, useAction } from '../../components/ui';
import { AuthShell } from '../AuthShell';

/** Élève dont le compte n'est pas ouvert : en attente, précision demandée, ou refus. */
export function PendingStudent() {
  const { profile, student, signOut, refresh } = useAuth();
  const { data: ref } = useRefData();
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const name = useUnsaved(); const study = useUnsaved();
  const state = profile?.review_state ?? null;
  const { data: review } = useLoad(async () => (profile && state ? fetchMyReview(profile.id, state) : null), [profile?.id, state]);
  // Page souvent laissée ouverte : au retour dessus, on regarde si la réponse est arrivée
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible') void refresh(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [refresh]);
  if (profile?.status === 'active') return <Navigate to="/eleve" replace />;
  const className = ref?.classes.find((c) => c.id === student?.class_id)?.name;
  const leave = <Button variant="ghost" onClick={() => void signOut().then(() => navigate('/'))}>Se déconnecter</Button>;

  if (state === 'rejected') {
    return (
      <AuthShell title="Inscription non acceptée">
        <p>L’administration de Khoulé Éducation n’a pas accepté votre inscription.</p>
        {review?.reason && <div className="alert alert-error"><div><strong>Motif</strong><p style={{ whiteSpace: 'pre-wrap' }}>{review.reason}</p></div></div>}
        <p className="muted">Si vous pensez qu’il s’agit d’une erreur, contactez l’administration ou votre établissement : cette décision peut être revue.</p>
        <div className="row">{leave}</div>
      </AuthShell>
    );
  }

  if (state === 'to_check') {
    return (
      <AuthShell title="Une précision est demandée" wide>
        <div className="alert alert-info"><div><strong>Message de l’administration</strong><p style={{ whiteSpace: 'pre-wrap' }}>{review?.reason ?? '…'}</p></div></div>
        <p>Corrigez ce qui est demandé, enregistrez, puis renvoyez votre dossier.</p>
        <h2 className="section-title">Votre nom</h2>
        <div {...name.props}><IdentityForm /></div>
        <h2 className="section-title" style={{ marginTop: '1.25rem' }}>Votre scolarité</h2>
        <div {...study.props}><StudentProfileForm /></div>
        <hr />
        {(name.dirty || study.dirty) && <p className="small" role="status">Enregistrez d’abord vos changements, puis renvoyez votre dossier.</p>}
        <div className="row">
          <Button loading={busy} disabled={name.dirty || study.dirty} onClick={() => void run(async () => {
            must(await supabase.rpc('resubmit_application')); await refresh();
          }, 'Dossier renvoyé. L’administration est prévenue.')}>Renvoyer mon dossier</Button>
          {leave}
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={`Merci ${profile?.first_name ?? ''} !`}>
      <p>Votre inscription est bien enregistrée{className ? <> en <b>{className}</b></> : ''}.</p>
      <p>Pour protéger les élèves, <b>chaque compte est vérifié par l’administration de Khoulé Éducation</b> avant
        de pouvoir accéder aux cours. Vous recevrez une notification dès que votre compte sera validé.</p>
      <div className="alert alert-info">
        <span>Vous pouvez aussi prévenir l’administration ou votre intervenant que vous venez de vous inscrire.</span>
      </div>
      <div className="row">
        <Button onClick={() => void refresh()}>Vérifier à nouveau</Button>
        {leave}
      </div>
    </AuthShell>
  );
}
