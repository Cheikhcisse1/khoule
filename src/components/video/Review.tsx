import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useAuth } from '../../auth/AuthProvider';
import { must, supabase } from '../../lib/supabase';
import { VIDEO_STATUS, type Video, type VideoStatus } from '../../lib/videos';
import { Badge, Button, Card, ConfirmButton, Field, Modal, useAction } from '../ui';

/** Supprime les fichiers puis la fiche : le droit d'effacer un fichier dépend de la fiche, qui doit donc partir en dernier. */
export async function deleteVideo(id: string) {
  const { data } = await supabase.storage.from('videos').list(id, { limit: 200 });
  if (data?.length) must(await supabase.storage.from('videos').remove(data.map((f) => `${id}/${f.name}`)));
  const gone = must(await supabase.from('videos').delete().eq('id', id).select('id')) as { id: string }[];
  if (!gone.length) throw new Error('Cette vidéo ne peut pas être supprimée : archivez-la.');
}

const HELP: Record<VideoStatus, string> = {
  draft: 'Vous seul et l’administration voyez cette vidéo.', pending: 'L’administration doit l’examiner avant sa publication.',
  approved: 'L’administration l’a acceptée : publiez-la quand vous voulez.', published: 'Visible par tous les élèves inscrits sur le site.',
  rejected: 'Cette vidéo n’a pas été acceptée.', archived: 'Retirée de la bibliothèque, mais conservée.',
};

/** Phrase affichée à côté du statut. Une vidéo « réservée aux cours » n'est vue que par les élèves des cours où elle a été ajoutée. */
function helpFor(video: Video, courses: number, admin: boolean) {
  if (video.status !== 'published' || video.visibility === 'all') return HELP[video.status];
  if (courses) return courses > 1 ? `Visible seulement par les élèves des ${courses} cours où elle est ajoutée.` : 'Visible seulement par les élèves du cours où elle est ajoutée.';
  // Un auteur ne lit que les liens de ses propres cours : on n'affirme rien sur ceux des autres
  return `${admin ? 'Aucun élève ne la voit encore : elle est réservée à des cours, mais n’est ajoutée à aucun.' : 'Réservée à des cours, mais vous ne l’avez ajoutée à aucun des vôtres.'} Choisissez-en un avec « Utiliser dans mes cours ».`;
}

/** Statut d'une vidéo et actions permises à son auteur ou à l'administration. La base vérifie chaque changement. */
export function VideoStatusPanel({ video, courses, onChange }: { video: Video; courses: number; onChange: () => Promise<unknown> | void }) {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const { busy, run } = useAction();
  const [ask, setAsk] = useState<'rejected' | 'draft' | null>(null);
  const [note, setNote] = useState('');
  const admin = profile!.role === 'admin';
  if (!admin && video.author_id !== profile!.id) return null;

  const to = (status: VideoStatus, done: string, review_note?: string) => run(async () => {
    // La fiche affichée doit être la dernière : on n'approuve pas un contenu modifié entre-temps
    const rows = must(await supabase.from('videos').update({ status, ...(admin && review_note !== undefined ? { review_note } : {}) })
      .eq('id', video.id).eq('updated_at', video.updated_at).select('id')) as { id: string }[];
    if (!rows.length) { await onChange(); throw new Error('Cette vidéo vient d’être modifiée : relisez-la avant de décider.'); }
    setAsk(null); setNote('');
    await onChange();
  }, done);
  const remove = () => run(async () => {
    await deleteVideo(video.id);
    navigate('/videos?espace=publications');
  }, 'Vidéo supprimée.');
  const s = video.status;

  return (
    <Card className="video-status">
      <div className="row"><Badge tone={VIDEO_STATUS[s].tone}>{VIDEO_STATUS[s].label}</Badge><span className="small muted">{helpFor(video, courses, admin)}</span></div>
      {video.review_note && <div className="warn-box" style={{ marginTop: '.6rem' }}><strong>{s === 'rejected' ? 'Motif du refus' : 'Corrections demandées'} :</strong> {video.review_note}</div>}
      <div className="row" style={{ marginTop: '.75rem' }}>
        {admin ? (
          <>
            {s !== 'published' && <Button disabled={busy} onClick={() => void to('published', 'Vidéo publiée.')}>Publier</Button>}
            {s === 'pending' && <Button variant="secondary" disabled={busy} onClick={() => void to('approved', 'Vidéo approuvée : son auteur peut la publier.')}>Approuver</Button>}
            {['pending', 'approved', 'published'].includes(s) && <Button variant="secondary" disabled={busy} onClick={() => setAsk('draft')}>{s === 'published' ? 'Dépublier et demander des corrections' : 'Demander des corrections'}</Button>}
            {['pending', 'approved'].includes(s) && <Button variant="ghost" disabled={busy} onClick={() => setAsk('rejected')}>Refuser</Button>}
          </>
        ) : (
          <>
            {['draft', 'rejected'].includes(s) && (video.source === 'youtube' || video.file_path) && <Button disabled={busy} onClick={() => void to('pending', 'Vidéo envoyée à l’administration.')}>Envoyer pour validation</Button>}
            {s === 'approved' && <Button disabled={busy} onClick={() => void to('published', 'Vidéo publiée.')}>Publier</Button>}
            {['pending', 'archived', 'published'].includes(s) && <Button variant="ghost" disabled={busy} onClick={() => void to('draft', 'Vidéo remise en brouillon.')}>{s === 'published' ? 'Dépublier' : 'Remettre en brouillon'}</Button>}
          </>
        )}
        {['approved', 'published'].includes(s) && <Button variant="ghost" disabled={busy} onClick={() => void to('archived', 'Vidéo archivée.')}>Archiver</Button>}
        {(admin || ['draft', 'rejected'].includes(s)) && <ConfirmButton variant="ghost" disabled={busy} message={`Supprimer définitivement « ${video.title} » et ses fichiers ?`} onConfirm={() => void remove()}>Supprimer</ConfirmButton>}
      </div>
      <Modal open={!!ask} onClose={() => setAsk(null)} title={ask === 'rejected' ? 'Refuser la vidéo' : 'Demander des corrections'}>
        <form className="form" onSubmit={(e) => { e.preventDefault(); void to(ask!, ask === 'rejected' ? 'Vidéo refusée : son auteur est prévenu.' : 'Demande envoyée à l’auteur.', note.trim()); }}>
          <Field label={ask === 'rejected' ? 'Motif du refus' : 'Corrections à faire'} hint="L’auteur lit ce message." required>
            <textarea rows={4} maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} required />
          </Field>
          <div className="modal-actions">
            <Button type="button" variant="ghost" onClick={() => setAsk(null)}>Annuler</Button>
            <Button type="submit" loading={busy} disabled={!note.trim()}>{ask === 'rejected' ? 'Refuser' : 'Envoyer la demande'}</Button>
          </div>
        </form>
      </Modal>
    </Card>
  );
}
