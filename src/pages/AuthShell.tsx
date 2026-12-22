import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Logo } from '../components/Logo';
import { usePageTitle } from '../components/ui';

/** Mise en page des écrans d'authentification. */
export function AuthShell({ title, subtitle, children, wide }:
  { title: string; subtitle?: ReactNode; children: ReactNode; wide?: boolean }) {
  usePageTitle(title);
  return (
    <main className="auth-page">
      <div className={`auth-card ${wide ? 'auth-card-wide' : ''}`}>
        <Link to="/" className="auth-logo"><Logo /></Link>
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
        {children}
      </div>
    </main>
  );
}
