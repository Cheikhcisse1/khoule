import { lazy } from 'react';

const KEY = 'khoule:rechargement';
const DELAY = 60_000;

/** Recharger une fois suffit après une mise à jour du site ; jamais en boucle, ni hors connexion. */
export function mayReload(last: string | null, now: number, online: boolean): boolean {
  return online && !(now - Number(last ?? 0) < DELAY);
}

function reloadOnce(): boolean {
  try {
    if (!mayReload(sessionStorage.getItem(KEY), Date.now(), navigator.onLine)) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch { return false; }   // sans stockage, rien n'empêcherait une boucle
  window.location.reload();
  return true;
}

/**
 * Page chargée à la demande. Un onglet resté ouvert pendant une mise à jour demande des fichiers
 * qui n'existent plus : la page est rechargée, à la même adresse, avec la nouvelle version.
 */
export const lazyPage: typeof lazy = (load) => lazy(() => load().catch((e: unknown) => {
  if (!reloadOnce()) throw e;
  return new Promise<never>(() => {});   // l'indicateur de chargement reste affiché jusqu'au rechargement
}));
