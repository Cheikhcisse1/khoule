import { Link } from 'react-router';
import { useLoad } from '../../lib/hooks';
import { fetchRecommended, fetchResume } from '../../lib/videos';
import { Card } from '../ui';
import { VideoRow } from './VideoCard';

/** Accueil de l'élève : reprendre une vidéo, ou en découvrir. Se charge à part : une erreur ici ne bloque jamais l'accueil. */
export function HomeVideos() {
  const { data } = useLoad(async () => {
    const resume = await fetchResume(2);
    const more = resume.length < 3 ? await fetchRecommended(4) : [];
    return { resume, more: more.filter((r) => !resume.some((v) => v.id === r.video.id)).slice(0, 3 - resume.length) };
  }, []);
  if (!data || (!data.resume.length && !data.more.length)) return null;
  return (
    <Card title={data.resume.length ? 'Reprendre une vidéo' : 'Vidéos pour toi'} actions={<Link to="/videos">Toutes les vidéos →</Link>}>
      <ul className="video-list">
        {data.resume.map((v) => <VideoRow key={v.id} video={v} />)}
        {data.more.map((r) => <VideoRow key={r.video.id} video={r.video} />)}
      </ul>
    </Card>
  );
}
