import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { frNumber, ticks, type Point } from '../../lib/dashboard';

const H = 210; const TOP = 22; const BOTTOM = 26; const RIGHT = 14;

/**
 * Une seule série dans le temps : colonnes (quantités par mois) ou courbe (niveau par semaine).
 * Survol, doigt ou flèches du clavier pour lire une valeur ; le tableau donne toutes les valeurs.
 */
export function TimeChart({ points, kind, label, unit, name, partial }: {
  points: Point[]; kind: 'columns' | 'line';
  /** Description complète, lue par les lecteurs d'écran */
  label: string;
  /** Nom de la valeur dans la bulle : « nouveaux comptes » */
  unit: string;
  name: (start: string, long: boolean) => string;
  /** La dernière période n'est pas terminée */
  partial?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [at, setAt] = useState<number | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const o = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
    o.observe(box.current);
    return () => o.disconnect();
  }, []);

  const scale = ticks(Math.max(...points.map((p) => p.value)));
  const top = scale[scale.length - 1];
  const left = 14 + frNumber(top).length * 7;
  const band = Math.max(0, width - left - RIGHT) / points.length;
  const x = (i: number) => left + band * (i + 0.5);
  const y = (v: number) => H - BOTTOM - (v / top) * (H - TOP - BOTTOM);
  const bar = Math.min(24, band * 0.62);
  // Étiquettes de l'axe : autant que la largeur le permet, toujours avec la dernière
  const every = Math.max(1, Math.ceil(52 / Math.max(1, band)));
  const last = points.length - 1;
  const move = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    setAt(Math.min(last, Math.max(0, Math.floor((clientX - r.left - left) / band))));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'Escape') return setAt(null);
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setAt((i) => Math.min(last, Math.max(0, (i ?? last + (e.key === 'ArrowLeft' ? 1 : -1)) + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
  const title = (i: number) => `${name(points[i].start, true)}${partial && i === last ? ' (en cours)' : ''}`;

  return (
    <div className="chart">
      <div className="chart-plot" ref={box} tabIndex={0} role="group" aria-label={`${label}. Flèches gauche et droite pour lire les valeurs.`} onKeyDown={key} onBlur={() => setAt(null)}
        onPointerMove={(e) => move(e.clientX)} onPointerDown={(e) => move(e.clientX)} onPointerLeave={() => setAt(null)} style={{ height: H }}>
        {width > 0 && (
          <svg width={width} height={H} aria-hidden>
            {scale.map((v) => (
              <g key={v}>
                <line x1={left} x2={width - RIGHT} y1={y(v)} y2={y(v)} className="chart-grid" />
                <text x={left - 8} y={y(v) + 4} textAnchor="end">{frNumber(v)}</text>
              </g>
            ))}
            {points.map((p, i) => (last - i) % every === 0 && <text key={p.start} x={x(i)} y={H - 8} textAnchor="middle">{name(p.start, false)}</text>)}
            {at !== null && kind === 'line' && <line x1={x(at)} x2={x(at)} y1={TOP} y2={H - BOTTOM} className="chart-cross" />}
            {kind === 'columns' ? points.map((p, i) => {
              const h = H - BOTTOM - y(p.value); const r = Math.min(4, h, bar / 2);
              return p.value > 0 && <path key={p.start} className={`chart-bar ${at === i ? 'on' : ''}`}
                d={`M${x(i) - bar / 2},${H - BOTTOM}v${-(h - r)}q0,${-r} ${r},${-r}h${bar - 2 * r}q${r},0 ${r},${r}v${h - r}z`} />;
            }) : (
              <>
                <polyline className="chart-line" points={points.map((p, i) => `${x(i)},${y(p.value)}`).join(' ')} />
                <circle className="chart-dot" cx={x(at ?? last)} cy={y(points[at ?? last].value)} r={5} />
              </>
            )}
            {at === null && points[last].value > 0 && <text className="chart-end" x={x(last)} y={y(points[last].value) - 10} textAnchor="middle">{frNumber(points[last].value)}</text>}
          </svg>
        )}
        {at !== null && width > 0 && (
          <div className="chart-tip" style={x(at) > width / 2 ? { right: width - x(at) + bar / 2 + 8 } : { left: x(at) + bar / 2 + 8 }}>
            <strong>{frNumber(points[at].value)}</strong> {unit}<span>{title(at)}</span>
          </div>
        )}
        <span className="sr-only" role="status">{at !== null ? `${title(at)} : ${points[at].value} ${unit}` : ''}</span>
      </div>
      <details className="chart-table">
        <summary>Voir le tableau</summary>
        <table className="table"><tbody>
          {points.map((p, i) => <tr key={p.start}><th scope="row">{title(i)}</th><td>{frNumber(p.value)}</td></tr>)}
        </tbody></table>
      </details>
    </div>
  );
}
