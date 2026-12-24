import { Navigate, useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { Logo } from '../../components/Logo';
import { InstructorProfileForm } from '../../components/ProfileForms';
import { AvailabilityEditor } from '../../components/Availability';
import { Button, Card, useAction } from '../../components/ui';
import { must, supabase } from '../../lib/supabase';
import { useLoad, useUnsaved } from '../../lib/hooks';
import { fetchMyReview } from '../../lib/enrollments';

/** Espace d'un intervenant dont la candidature n'est pas encore validée. */
export function Application() {
  const { profile, instructor, signOut, refresh } = useAuth();
  const { busy, run } = useAction();
  const form = useUnsaved();
  const toCheck = profile?.review_state === 'to_check';
  const { data: review } = useLoad(async () => (profile && toCheck ? fetchMyReview(profile.id, 'to_check') : null), [profile?.id, toCheck]);
  const navigate = useNavigate();
  if (profile?.status === 'active') return <Navigate to="/intervenant" replace />;

  const rejected = instructor?.application_status === 'rejected';

  return (
    <div className="application">
      <header className="application-head">
        <Logo />
        <Button variant="ghost" onClick={() => void signOut().then(() => navigate('/'))}>Se déconnecter</Button>
      </header>
      <div className="application-body">
        {rejected ? (
          <div className="alert alert-error">
            <div>
              <strong>Votre candidature n’a pas été retenue.</strong>
              {instructor?.rejection_reason && <p>Motif : {instructor.rejection_reason}</p>}
              <p>Vous pouvez compléter votre profil ci-dessous et contacter l’administration.</p>
            </div>
          </div>
        ) : toCheck ? (
          <div className="alert alert-info">
            <div>
              <strong>L’administration vous demande une précision</strong>
              {review?.reason && <p style={{ whiteSpace: 'pre-wrap' }}>{review.reason}</p>}
              <p>Complétez votre profil ci-dessous, enregistrez-le, puis renvoyez votre candidature.</p>
              {form.dirty && <p role="status"><strong>Enregistrez d’abord vos changements.</strong></p>}
            </div>
            <Button loading={busy} disabled={form.dirty} onClick={() => void run(async () => {
              must(await supabase.rpc('resubmit_application')); await refresh();
            }, 'Candidature renvoyée. L’administration est prévenue.')}>Renvoyer ma candidature</Button>
          </div>
        ) : (
          <div className="alert alert-info">
            <div>
              <strong>Merci {profile?.first_name}, votre candidature est en cours d’examen</strong>
              <p>Complétez votre profil pour aider l’administration à vous affecter aux bonnes classes et matières.
                Vous recevrez une notification dès la validation.</p>
            </div>
          </div>
        )}
        <Card title="Mon profil d’intervenant">
          <div {...form.props}><InstructorProfileForm /></div>
        </Card>
        {profile && (
          <Card title="Mes disponibilités dans la semaine">
            <p className="small muted">Indiquez les jours et heures où vous pouvez donner cours (en salle ou en ligne).</p>
            <AvailabilityEditor instructorId={profile.id} />
          </Card>
        )}
      </div>
    </div>
  );
}
