import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { fullName } from '../../lib/format';
import { readable } from '../../lib/color';
import { duration, seenPct, VIDEO_STATUS, type Video } from '../../lib/videos';
import { FavoriteButton } from '../Favorite';
import { Icon } from '../Icon';
import { Badge, Progress } from '../ui';

export function VideoThumb({ video }: { video: Video }) {
  const pct = seenPct(video);
  return (
    <span className="video-thumb" style={{ background: readable(video.subject?.color ?? '#188038') }}>
      {video.thumb ? <img src={video.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.hidden = true; }} /> : null}
      <Icon name="movie" />
      {video.duration_s ? <span className="video-time">{duration(video.duration_s)}</span> : null}
      {pct > 0 && <span className="video-seen" style={{ width: `${pct}%` }} aria-hidden />}
    </span>
  );
}

export const videoAuthor = (v: Video) => v.source === 'youtube' ? (v.channel ?? 'YouTube') : v.author ? fullName(v.author) : 'Khoulé Éducation';

export function VideoCard({ video, note, query = '', footer }: { video: Video; note?: string; query?: string; footer?: ReactNode }) {
  const pct = seenPct(video);
  return (
    <article className="video-card">
      <Link to={`/videos/${video.id}${query}`} className="video-card-link">
        <VideoThumb video={video} />
        <span className="video-card-body">
          <span className="small muted">{video.subject?.name} · {video.class?.code}{video.chapter ? ` · ${video.chapter}` : ''}</span>
          <strong className="clamp-2">{video.title}</strong>
          <span className="small muted clamp-1">{videoAuthor(video)}</span>
          {note && <span className="small video-note">{note}</span>}
        </span>
      </Link>
      <div className="video-card-foot">
        <span className="row">
          {video.status !== 'published' && <Badge tone={VIDEO_STATUS[video.status].tone}>{VIDEO_STATUS[video.status].label}</Badge>}
          {video.unavailable_at && <Badge tone="danger">Indisponible</Badge>}
          {pct === 100 ? <Badge tone="success">Terminée</Badge> : pct > 0 ? <span className="small muted">Vue à {pct} %</span> : null}
          {video.source === 'youtube' && <Badge>YouTube</Badge>}
        </span>
        {footer ?? <FavoriteButton kind="video" id={video.id} title={video.title} />}
      </div>
    </article>
  );
}

export function VideoRow({ video, children, query = '', n }: { video: Video; children?: ReactNode; query?: string; n?: number }) {
  const pct = seenPct(video);
  return (
    <li className="video-row">
      {n !== undefined && <span className={`lesson-num ${pct === 100 ? 'done' : ''}`}>{pct === 100 ? '✓' : n}</span>}
      <Link to={`/videos/${video.id}${query}`} className="video-row-link">
        <VideoThumb video={video} />
        <span className="video-row-text">
          <strong>{video.title}</strong>
          <span className="small muted">{video.subject?.name} · {video.class?.code} · {videoAuthor(video)}</span>
          {pct > 0 && pct < 100 && <Progress value={pct} max={100} />}
        </span>
      </Link>
      {children && <div className="row">{children}</div>}
    </li>
  );
}
