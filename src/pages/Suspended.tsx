import { useNavigate } from 'react-router';
import { useLoad } from '../lib/hooks';
import { fetchMyReview } from '../lib/enrollments';
import { useAuth } from '../auth/AuthProvider';
import { Button } from '../components/ui';
import { AuthShell } from './AuthShell';

export function Suspended() {
  const { profile, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: review } = useLoad(async () => (profile?.status === 'suspended' ? fetchMyReview(profile.id, 'suspended') : null), [profile?.id, profile?.status]);
  return (
    <AuthShell title="Compte suspendu">
      <p>Votre compte a été suspendu par l’administration de Khoulé Éducation.</p>
      {review?.reason && <div className="alert alert-error"><div><strong>Motif</strong><p style={{ whiteSpace: 'pre-wrap' }}>{review.reason}</p></div></div>}
      <p className="muted">Pour toute question, contactez le responsable de la plateforme ou votre intervenant.</p>
      <Button variant="secondary" className="btn-block" onClick={() => void signOut().then(() => navigate('/'))}>
        Se déconnecter
      </Button>
    </AuthShell>
  );
}
