import { Suspense, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate, useNavigationType } from 'react-router';
import { useAuth } from '../auth/AuthProvider';
import { supabase } from '../lib/supabase';
import { fullName, timeAgo } from '../lib/format';
import type { AppNotification, Role } from '../lib/types';
import type { IconName } from '../lib/icons';
import { Icon } from './Icon';
import { Avatar, Spinner } from './ui';
import { Logo } from './Logo';
import { ErrorBoundary } from './ErrorBoundary';
import { roleLabel, useMySchools } from '../lib/schools';
import { useIsLead } from '../lib/crm';
import { useRefData } from '../lib/hooks';
import { ForcePassword } from './ForcePassword';

/** `short` : libellé court de la barre du bas sur téléphone, qui reprend les quatre premières entrées ainsi marquées. */
interface NavEntry { to: string; label: string; icon: IconName; short?: string; end?: boolean; section?: string }

// Menus courts et groupés : l'essentiel d'abord, puis Ressources et Échanges (repère : Google Classroom)
const NAV: Record<Role, NavEntry[]> = {
  parent: [
    { to: '/parent', label: 'Mes enfants', short: 'Enfants', icon: 'group', end: true },
    { to: '/annonces', label: 'Annonces', short: 'Annonces', icon: 'campaign' },
  ],
  student: [
    { to: '/eleve', label: 'Accueil', short: 'Accueil', icon: 'home', end: true },
    { to: '/eleve/cours', label: 'Mes cours', short: 'Cours', icon: 'menu_book' },
    { to: '/eleve/devoirs', label: 'Devoirs', short: 'Devoirs', icon: 'assignment' },
    { to: '/eleve/notes', label: 'Notes & progression', icon: 'insights' },
    { to: '/assistant', label: 'Coup de pouce', short: 'Assistant', icon: 'lightbulb' },
    { to: '/documents', label: 'Documents & annales', icon: 'folder_open', section: 'Ressources' },
    { to: '/videos', label: 'Cours vidéo', icon: 'movie' },
    { to: '/favoris', label: 'Mes favoris', icon: 'star' },
    { to: '/calendrier', label: 'Calendrier', icon: 'calendar_month' },
    { to: '/questions', label: 'Questions', icon: 'help', section: 'Échanges' },
    { to: '/messages', label: 'Messages', short: 'Messages', icon: 'chat' },
    { to: '/annonces', label: 'Annonces', icon: 'campaign' },
  ],
  instructor: [
    { to: '/intervenant', label: 'Tableau de bord', short: 'Accueil', icon: 'home', end: true },
    { to: '/intervenant/cours', label: 'Mes cours', short: 'Cours', icon: 'menu_book' },
    { to: '/intervenant/appel', label: 'Appel', short: 'Appel', icon: 'how_to_reg' },
    { to: '/intervenant/planning', label: 'Planning', icon: 'event_note' },
    { to: '/intervenant/corrections', label: 'Corrections', short: 'Copies', icon: 'task_alt' },
    { to: '/intervenant/suivi', label: 'Suivi des élèves', icon: 'insights' },
    { to: '/assistant', label: 'Assistant IA', short: 'Assistant', icon: 'smart_toy' },
    { to: '/documents', label: 'Documents & annales', short: 'Documents', icon: 'upload_file', section: 'Ressources' },
    { to: '/videos', label: 'Cours vidéo', icon: 'movie' },
    { to: '/favoris', label: 'Mes favoris', icon: 'star' },
    { to: '/calendrier', label: 'Calendrier', icon: 'calendar_month' },
    { to: '/questions', label: 'Questions', icon: 'help', section: 'Échanges' },
    { to: '/messages', label: 'Messages', short: 'Messages', icon: 'chat' },
    { to: '/annonces', label: 'Annonces', icon: 'campaign' },
  ],
  admin: [
    { to: '/admin', label: 'Tableau de bord', short: 'Accueil', icon: 'dashboard', end: true },
    { to: '/admin/inscriptions', label: 'Inscriptions', icon: 'how_to_reg', section: 'Communauté' },
    { to: '/admin/personnes', label: 'Personnes', short: 'Personnes', icon: 'group' },
    { to: '/admin/ecoles', label: 'Établissements', icon: 'apartment' },
    { to: '/admin/affectations', label: 'Affectations', icon: 'assignment_ind' },
    { to: '/admin/annonces', label: 'Annonces', icon: 'campaign' },
    { to: '/messages', label: 'Messages', short: 'Messages', icon: 'chat' },
    { to: '/admin/cours', label: 'Tous les cours', short: 'Cours', icon: 'menu_book', section: 'Pédagogie' },
    { to: '/admin/suivi', label: 'Suivi pédagogique', icon: 'insights' },
    { to: '/documents', label: 'Documents & annales', icon: 'upload_file' },
    { to: '/videos', label: 'Cours vidéo', icon: 'movie' },
    { to: '/favoris', label: 'Mes favoris', icon: 'star' },
    { to: '/admin/referentiel', label: 'Classes & matières', icon: 'category' },
    { to: '/intervenant/corrections', label: 'Corrections & notes', icon: 'task_alt' },
    { to: '/calendrier', label: 'Calendrier', icon: 'calendar_month' },
    { to: '/questions', label: 'Questions', icon: 'help', section: 'Contrôle' },
    { to: '/admin/moderation', label: 'Modération', icon: 'shield' },
    { to: '/admin/journal', label: 'Journal', icon: 'fact_check' },
    { to: '/admin/automatisations', label: 'Automatisations', icon: 'bolt' },
    { to: '/admin/ia', label: 'Usage de l’IA', icon: 'lightbulb' },
    { to: '/assistant', label: 'Assistant IA', icon: 'smart_toy' },
    { to: '/recherche', label: 'Recherche', icon: 'search' },
  ],
};

// Outils d'enseignant masqués pour un responsable d'établissement (il gère tout depuis « Mon école »)
const LEADER_HIDDEN = ['/intervenant', '/intervenant/cours', '/intervenant/appel', '/intervenant/planning', '/intervenant/corrections', '/intervenant/suivi'];

export function Layout() {
  const { profile, student, signOut } = useAuth();
  const { data: ref } = useRefData();
  const [menuOpen, setMenuOpen] = useState(false);
  const [q, setQ] = useState('');
  const navigate = useNavigate();
  const location = useLocation();

  const nav = useNavigationType();
  const sidebar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);

  useEffect(() => {
    setMenuOpen(false);
    // Nouvelle page : on repart du haut (le bouton « Précédent » garde la position du navigateur)
    if (nav !== 'POP') window.scrollTo(0, 0);
  }, [location.pathname, nav]);

  // Menu ouvert sur téléphone : le clavier y entre, Échap le ferme et rend le focus au bouton
  useEffect(() => {
    if (!menuOpen) return;
    sidebar.current?.querySelector<HTMLElement>('nav a')?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); menuButton.current?.focus(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  // « Mon école » apparaît pour les responsables d'établissement (directeur, proviseur, filière)
  const { data: mySchools } = useMySchools(profile?.id);
  const lead = useIsLead(profile?.role === 'instructor' ? profile.id : undefined);

  if (!profile) return null;
  const items: NavEntry[] = mySchools?.length
    ? (profile.role === 'instructor'
        ? [{ to: '/ecole', label: 'Mon école', short: 'École', icon: 'school' } as NavEntry, ...NAV.instructor.filter((i) => !LEADER_HIDDEN.includes(i.to))]
        : [...NAV[profile.role].slice(0, 1), { to: '/ecole', label: 'Mon école', short: 'École', icon: 'school' } as NavEntry, ...NAV[profile.role].slice(1)])
    : [...NAV[profile.role]];
  if (lead) items.splice(items.findIndex((i) => i.to === '/assistant'), 0, { to: '/admin/suivi', label: 'Suivi pédagogique', icon: 'insights' });
  const quick = items.filter((i) => i.short).slice(0, 4);

  const onSearch = (e: FormEvent) => {
    e.preventDefault();
    if (q.trim()) navigate(`/recherche?q=${encodeURIComponent(q.trim())}`);
  };

  return (
    <div className={`shell ${menuOpen ? 'menu-open' : ''}`}>
      <a href="#contenu" className="skip-link" onClick={(e) => { e.preventDefault(); main.current?.focus(); }}>Aller au contenu</a>
      <aside className="sidebar" id="menu" ref={sidebar}>
        <Link to="/" className="sidebar-brand"><Logo /></Link>
        <nav aria-label="Navigation principale">
          {items.map((i) => (
            <div key={i.to}>
              {i.section && <div className="nav-section">{i.section}</div>}
              <NavLink to={i.to} end={i.end} className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
                <Icon name={i.icon} />
                {i.label}
              </NavLink>
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <NavLink to="/profil" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Icon name="account_circle" />Mon profil
          </NavLink>
          <button className="nav-item" onClick={() => void signOut().then(() => navigate('/'))}>
            <Icon name="logout" />Se déconnecter
          </button>
        </div>
      </aside>
      <div className="sidebar-overlay" onClick={() => setMenuOpen(false)} />

      <div className="main">
        <header className="topbar">
          {profile.role === 'parent' ? <span className="search-none" /> : <form className="search" onSubmit={onSearch} role="search">
            <Icon name="search" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={profile.role === 'admin' ? 'Rechercher une personne, un cours, un établissement…' : 'Rechercher un cours, une matière, un intervenant…'}
              aria-label="Rechercher" />
          </form>}
          <NotificationBell userId={profile.id} />
          <Link to="/profil" className="user-chip">
            <Avatar person={profile} size={34} />
            <span className="user-chip-text">
              <strong>{fullName(profile)}</strong>
              <small>{roleLabel(profile.role, { staff: mySchools, higherEd: ref?.classes.find((c) => c.id === student?.class_id)?.cycle === 'superieur' })}</small>
            </span>
          </Link>
        </header>
        <OfflineBanner />
        <main className="content" id="contenu" ref={main} tabIndex={-1}>
          <ErrorBoundary resetKey={location.pathname}><Suspense fallback={<Spinner />}><Outlet /></Suspense></ErrorBoundary>
          <ForcePassword />
        </main>
      </div>

      <nav className="bottom-nav" aria-label="Accès rapide">
        {quick.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? 'active' : '')}>
            {({ isActive }) => <><Icon name={i.icon} filled={isActive} />{i.short}</>}
          </NavLink>
        ))}
        <button type="button" ref={menuButton} aria-expanded={menuOpen} aria-controls="menu" onClick={() => setMenuOpen((o) => !o)}>
          <Icon name="menu" />Menu
        </button>
      </nav>
    </div>
  );
}

function OfflineBanner() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  if (online) return null;
  return <div className="offline-banner" role="status"><Icon name="cloud_off" /> Hors connexion : les données s’afficheront dès le retour du réseau.</div>;
}

function NotificationBell({ userId }: { userId: string }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  useEffect(() => {
    let cancelled = false;
    supabase.from('notifications').select('*').order('created_at', { ascending: false }).limit(20)
      .then(({ data }) => !cancelled && setItems((data as AppNotification[]) ?? []));
    // Temps réel : nouvelles notifications de l'utilisateur
    const channel = supabase
      .channel(`notif-${userId}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` },
        (payload) => setItems((prev) => [payload.new as AppNotification, ...prev].slice(0, 30)))
      .subscribe();
    return () => {
      cancelled = true;
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  useEffect(() => {
    const close = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, []);

  const unread = items.filter((n) => !n.read_at).length;

  const markAll = async () => {
    const now = new Date().toISOString();
    setItems((prev) => prev.map((n) => ({ ...n, read_at: n.read_at ?? now })));
    await supabase.from('notifications').update({ read_at: now }).is('read_at', null);
  };

  const openItem = async (n: AppNotification) => {
    setOpen(false);
    if (!n.read_at) {
      setItems((prev) => prev.map((x) => (x.id === n.id ? { ...x, read_at: new Date().toISOString() } : x)));
      await supabase.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', n.id);
    }
    if (n.link) navigate(n.link);
  };

  return (
    <div className="bell" ref={ref}>
      <button className="icon-btn" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-label={`Notifications (${unread} non lues)`}>
        <Icon name="notifications" />{unread > 0 && <span className="bell-count">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="dropdown">
          <div className="dropdown-head">
            <strong>Notifications</strong>
            {unread > 0 && <button className="link" onClick={() => void markAll()}>Tout marquer comme lu</button>}
          </div>
          {items.length === 0 ? (
            <p className="muted pad">Aucune notification pour l’instant.</p>
          ) : (
            <ul className="notif-list">
              {items.map((n) => (
                <li key={n.id}>
                  <button className={`notif ${n.read_at ? '' : 'unread'}`} onClick={() => void openItem(n)}>
                    <strong>{n.title}</strong>
                    {n.body && <span>{n.body}</span>}
                    <small>{timeAgo(n.created_at)}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
