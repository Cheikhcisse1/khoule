import {
  createContext, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type ReactNode,
} from 'react';
import { Icon } from './Icon';
import { readable } from '../lib/color';
import { initials } from '../lib/format';
import type { IconName } from '../lib/icons';

// ---------------------------------------------------------------------------
// Notifications éphémères (toasts)
// ---------------------------------------------------------------------------
type ToastKind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: ToastKind; text: string }
const ToastContext = createContext<(text: string, kind?: ToastKind) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: ToastKind = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t, { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4500);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`} role={t.kind === 'error' ? 'alert' : undefined}>{t.text}</div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);

/** Exécute une action asynchrone avec gestion du chargement et des erreurs. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (fn: () => Promise<unknown>, success?: string) => {
      setBusy(true);
      try {
        await fn();
        if (success) toast(success);
        return true;
      } catch (e) {
        toast(e instanceof Error ? e.message : String(e), 'error');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [toast],
  );
  return { busy, run };
}

// ---------------------------------------------------------------------------
// Composants de base
// ---------------------------------------------------------------------------
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';

export function Button({ variant = 'primary', loading, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; loading?: boolean }) {
  return (
    <button className={`btn btn-${variant} ${className}`} {...rest} disabled={loading || rest.disabled}>
      {loading && <span className="spinner spinner-sm" aria-hidden />}
      {children}
    </button>
  );
}

export function Card({ children, className = '', title, actions }:
  { children: ReactNode; className?: string; title?: ReactNode; actions?: ReactNode }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-head">
          {title && <h2 className="card-title">{title}</h2>}
          {actions && <div className="card-actions">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

/** Titre de l'onglet du navigateur : on retrouve la page dans l'historique, et les lecteurs d'écran l'annoncent. */
const SITE_TITLE = document.title;
export function usePageTitle(title?: string) {
  useEffect(() => {
    if (!title) return;
    document.title = `${title} · Khoulé Éducation`;
    return () => { document.title = SITE_TITLE; };
  }, [title]);
}

export function PageHeader({ title, subtitle, actions, pageTitle }:
  { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; pageTitle?: string }) {
  usePageTitle(pageTitle ?? (typeof title === 'string' ? title : undefined));
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Spinner() {
  return <div className="center pad"><span className="spinner" aria-label="Chargement" /></div>;
}

export function FullPageSpinner() {
  return <div className="full-center"><span className="spinner" aria-label="Chargement" /></div>;
}

export function Empty({ icon = 'inbox', title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon"><Icon name={icon} /></div>
      <p className="empty-title">{title}</p>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function ErrorBox({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="alert alert-error" role="alert">
      <span>{error}</span>
      {onRetry && <Button variant="ghost" onClick={onRetry}>Réessayer</Button>}
    </div>
  );
}

export function Badge({ children, tone = 'neutral', color }:
  { children: ReactNode; tone?: 'neutral' | 'success' | 'warning' | 'danger' | 'info'; color?: string }) {
  return (
    <span className={`badge badge-${tone}`} style={color ? { background: `${color}1f`, color: readable(color, 6) } : undefined}>
      {children}
    </span>
  );
}

export function Avatar({ person, size = 36 }: { person?: { first_name: string; last_name: string } | null; size?: number }) {
  return (
    <span className="avatar" style={{ width: size, height: size, fontSize: size * 0.38 }} aria-hidden>
      {initials(person)}
    </span>
  );
}

export function Modal({ open, title, onClose, children, wide }:
  { open: boolean; title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  // Clavier : le focus entre dans la fenêtre, y reste (Tab), puis revient au bouton qui l'a ouverte
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    if (!box.current?.contains(before)) box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      const all = document.querySelectorAll('.modal');
      if (!box.current || all[all.length - 1] !== box.current) return;   // seule la fenêtre du dessus réagit
      if (e.key === 'Escape') return close.current();
      if (e.key !== 'Tab') return;
      const items = [...box.current.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, summary, [tabindex="0"]')]
        .filter((el) => !el.matches(':disabled') && el.tabIndex >= 0 && el.getClientRects().length > 0);
      const at = document.activeElement;
      const out = !box.current.contains(at) || at === box.current;
      if (e.shiftKey ? out || at === items[0] : !box.current.contains(at) || at === items[items.length - 1]) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={box} tabIndex={-1}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
        </header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

export function Field({ label, hint, children, required }:
  { label: string; hint?: string; children: ReactNode; required?: boolean }) {
  return (
    <label className="field">
      <span className="field-label">{label}{required && <span className="req"> *</span>}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export interface TabItem<T extends string> { id: T; label: string; icon?: IconName; count?: number }

export function Tabs<T extends string>({ tabs, value, onChange }:
  { tabs: TabItem<T>[]; value: T; onChange: (v: T) => void }) {
  // Sur téléphone, l'onglet ouvert par un lien peut être hors de l'écran : on fait défiler la barre jusqu'à lui
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = bar.current?.querySelector<HTMLElement>('.tab-active');
    if (on && bar.current) bar.current.scrollLeft = on.offsetLeft - bar.current.offsetLeft - (bar.current.clientWidth - on.offsetWidth) / 2;
  }, [value]);
  // Flèches gauche et droite, comme pour des onglets natifs
  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const i = tabs.findIndex((t) => t.id === value);
    const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    onChange(tabs[to].id);
    bar.current?.querySelectorAll<HTMLElement>('[role=tab]')[to]?.focus();
  };
  return (
    <div className="tabs" role="tablist" ref={bar} onKeyDown={onKey}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} tabIndex={value === t.id ? 0 : -1}
          className={`tab ${value === t.id ? 'tab-active' : ''}`} onClick={() => onChange(t.id)}>
          {t.icon && <Icon name={t.icon} />}
          {t.label}
          {t.count !== undefined && t.count > 0 && <span className="tab-count">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

export function StatCard({ label, value, icon, tone = 'green', hint }:
  { label: string; value: ReactNode; icon: IconName; tone?: 'green' | 'gold' | 'clay' | 'blue'; hint?: string }) {
  return (
    <div className={`stat stat-${tone}`}>
      <span className="stat-icon"><Icon name={icon} /></span>
      <div>
        <div className="stat-value">{value}</div>
        <div className="stat-label">{label}</div>
        {hint && <div className="stat-hint">{hint}</div>}
      </div>
    </div>
  );
}

export function Progress({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="progress-bar" style={{ width: `${pct}%` }} />
    </div>
  );
}

export function BarList({ items, unit = '' }: { items: { label: string; value: number }[]; unit?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (items.length === 0) return <p className="muted">Pas encore de données.</p>;
  return (
    <ul className="barlist">
      {items.map((i) => (
        <li key={i.label}>
          <span className="barlist-label">{i.label}</span>
          <span className="barlist-track"><span className="barlist-bar" style={{ width: `${(i.value / max) * 100}%` }} /></span>
          <span className="barlist-value">{i.value}{unit}</span>
        </li>
      ))}
    </ul>
  );
}

/** Bouton qui demande confirmation avant une action destructive. */
export function ConfirmButton({ onConfirm, children, message = 'Confirmer cette action ?', variant = 'danger', ...rest }:
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { onConfirm: () => void; message?: string; variant?: Variant }) {
  return (
    <Button variant={variant} {...rest} onClick={() => window.confirm(message) && onConfirm()}>
      {children}
    </Button>
  );
}

/** Affiche du texte en conservant les retours à la ligne et en rendant les liens cliquables. */
export function RichText({ text }: { text: string | null }) {
  if (!text) return null;
  const parts = text.split(/(https:\/\/[^\s]+)/g);
  return (
    <div className="richtext">
      {parts.map((p, i) =>
        p.startsWith('https://') ? <a key={i} href={p} target="_blank" rel="noopener noreferrer">{p}</a> : <span key={i}>{p}</span>,
      )}
    </div>
  );
}
