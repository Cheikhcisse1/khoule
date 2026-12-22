import { Link } from 'react-router';
import { Icon } from '../components/Icon';
import type { IconName } from '../lib/icons';
import { must, supabase } from '../lib/supabase';
import { useLoad } from '../lib/hooks';
import { openFile } from '../lib/storage';
import { Card, Empty, ErrorBox, PageHeader, Spinner, useToast } from '../components/ui';
import { FavoriteButton, type FavoriteKind } from '../components/Favorite';

interface Fav {
  kind: FavoriteKind; ref_id: string; title: string; context: string | null; course_id: string | null;
  file_path: string | null; url: string | null;
}

const GROUPS: { kind: FavoriteKind; label: string; icon: IconName }[] = [
  { kind: 'course', label: 'Cours', icon: 'menu_book' }, { kind: 'lesson', label: 'Leçons', icon: 'menu_book' }, { kind: 'quiz', label: 'Quiz', icon: 'quiz' },
  { kind: 'video', label: 'Cours vidéo', icon: 'movie' },
  { kind: 'material', label: 'Supports de cours', icon: 'folder_open' }, { kind: 'library', label: 'Documents & annales', icon: 'history_edu' },
];

const linkOf = (f: Fav) => f.kind === 'course' ? `/cours/${f.course_id}` : f.kind === 'lesson' ? `/cours/${f.course_id}?onglet=lessons`
  : f.kind === 'quiz' ? `/quiz/${f.ref_id}` : f.kind === 'video' ? `/videos/${f.ref_id}` : null;

export function FavoritesPage() {
  const { data, error, loading, reload } = useLoad(async () => must(await supabase.rpc('my_favorites')) as Fav[], []);
  const toast = useToast();
  if (loading && !data) return <Spinner />;
  if (error || !data) return <ErrorBox error={error ?? ''} onRetry={reload} />;

  const open = (f: Fav) => {
    if (f.url) window.open(f.url, '_blank', 'noopener');
    else if (f.file_path) openFile(f.kind === 'library' ? 'library' : 'course-materials', f.file_path).catch((e: Error) => toast(e.message, 'error'));
  };

  return (
    <>
      <PageHeader title="Mes favoris" subtitle="Les contenus que vous avez mis de côté. Vous seul les voyez." />
      {data.length === 0 && (
        <Card><Empty icon="star" title="Aucun favori pour le moment">Touchez l’étoile sur un cours, une leçon, un quiz, une vidéo ou un document pour le retrouver ici.</Empty></Card>
      )}
      {GROUPS.map((g) => {
        const items = data.filter((f) => f.kind === g.kind);
        return items.length > 0 && (
          <Card key={g.kind} title={g.label}>
            <ul className="materials">
              {items.map((f) => {
                const to = linkOf(f);
                const body = <><span className="material-icon"><Icon name={g.icon} /></span>
                  <span><strong>{f.title}</strong>{f.context && <small className="muted">{f.context}</small>}</span></>;
                return (
                  <li key={f.ref_id}>
                    {to ? <Link className="material" to={to}>{body}</Link> : <button className="material" onClick={() => open(f)}>{body}</button>}
                    <FavoriteButton kind={f.kind} id={f.ref_id} title={f.title} onChange={() => void reload()} />
                  </li>
                );
              })}
            </ul>
          </Card>
        );
      })}
    </>
  );
}
