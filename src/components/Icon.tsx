import type { IconName } from '../lib/icons';

/**
 * Icône Material Symbols, seule famille d'icônes du site. Décorative : elle est masquée aux lecteurs d'écran,
 * donc un bouton qui ne contient qu'une icône doit porter un `aria-label`.
 */
export function Icon({ name, filled }: { name: IconName; filled?: boolean }) {
  return <span className={`material-symbols-rounded${filled ? ' filled' : ''}`} aria-hidden>{name}</span>;
}
