import { Link } from 'react-router';
import { Icon } from '../components/Icon';
import { Logo } from '../components/Logo';
import type { IconName } from '../lib/icons';

const LEVELS = [
  { cycle: 'Élémentaire', classes: 'CI · CP · CE1 · CE2 · CM1 · CM2' },
  { cycle: 'Collège', classes: '6e · 5e · 4e · 3e' },
  { cycle: 'Lycée', classes: 'Seconde · Première · Terminale' },
  { cycle: 'Supérieur (LMD)', classes: 'Licence 1 → Master 2 · cours, TD et TP' },
];

// Uniquement des fonctions qui existent : pas de faux cours, d'horaires ni de noms inventés
const FEATURES: { icon: IconName; title: string; text: string }[] = [
  { icon: 'menu_book', title: 'Des cours et des annales', text: 'Leçons, supports et sujets d’examen, classe par classe.' },
  { icon: 'quiz', title: 'Des quiz corrigés tout de suite', text: 'Avec une explication pour comprendre ses erreurs.' },
  { icon: 'task_alt', title: 'Des devoirs relus par un intervenant', text: 'Une note, et surtout des conseils pour progresser.' },
  { icon: 'lightbulb', title: 'Un coup de pouce quand on bloque', text: 'L’assistant met sur la piste sans donner la réponse.' },
];

// Réseaux du fondateur affichés dans le pied de page (icônes : Simple Icons, licence CC0)
const SOCIAL: { name: string; url: string; color: string; icon: string }[] = [
  { name: 'LinkedIn', url: 'https://www.linkedin.com/in/cheikh-cisse-/', color: '#0a66c2', icon: 'M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z' },
  { name: 'Facebook', url: 'https://www.facebook.com/ladiva.fop', color: '#0866ff', icon: 'M9.101 23.691v-7.98H6.627v-3.667h2.474v-1.58c0-4.085 1.848-5.978 5.858-5.978.401 0 .955.042 1.468.103a8.68 8.68 0 0 1 1.141.195v3.325a8.623 8.623 0 0 0-.653-.036 26.805 26.805 0 0 0-.733-.009c-.707 0-1.259.096-1.675.309a1.686 1.686 0 0 0-.679.622c-.258.42-.374.995-.374 1.752v1.297h3.919l-.386 2.103-.287 1.564h-3.246v8.245C19.396 23.238 24 18.179 24 12.044c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.628 3.874 10.35 9.101 11.647Z' },
  { name: 'Instagram', url: 'https://www.instagram.com/cheikhc0532020/', color: '#e4405f', icon: 'M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077' },
  // 07 45 04 80 01 : numéro français, format international pour WhatsApp
  { name: 'WhatsApp', url: 'https://wa.me/33745048001', color: '#25d366', icon: 'M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z' },
];

const STEPS = [
  { n: '1', title: 'Je crée mon compte', text: 'L’élève indique sa classe ; le parent ou tuteur donne son accord.' },
  { n: '2', title: 'Je rejoins mes cours', text: 'Les cours de ma classe apparaissent : je m’inscris en un clic.' },
  { n: '3', title: 'J’apprends chaque semaine', text: 'Des séances tout au long de la semaine, en salle ou en ligne, selon les disponibilités des intervenants.' },
  { n: '4', title: 'Je progresse', text: 'Exercices, devoirs corrigés, notes et questions aux intervenants.' },
];

export function Landing() {
  return (
    <div className="landing">
      <header className="landing-nav">
        <Logo />
        <nav>
          <Link to="/connexion" className="btn btn-ghost">Se connecter</Link>
          <Link to="/inscription" className="btn btn-primary">S’inscrire</Link>
        </nav>
      </header>

      <main>
      <section className="hero">
        <div className="hero-text">
          <p className="eyebrow">Soutien scolaire communautaire · Khoulé, Sénégal</p>
          <h1>Ensemble, faisons réussir <span>nos enfants et notre jeunesse</span>.</h1>
          <p className="hero-lead">
            Tout au long de la semaine, des enseignants, professeurs et étudiants originaires de Khoulé
            accompagnent les élèves de la CI à la Terminale et les étudiants jusqu’au Master — en salle comme en ligne.
          </p>
          <div className="hero-cta">
            <Link to="/inscription?profil=eleve" className="btn btn-primary btn-lg">Je suis élève</Link>
            <Link to="/inscription?profil=etudiant" className="btn btn-primary btn-lg">Je suis étudiant</Link>
            <Link to="/inscription?profil=intervenant" className="btn btn-ghost btn-lg">Je veux enseigner</Link>
          </div>
          <p className="small">Parent d’élève ? <Link to="/inscription?profil=parent">Créez votre compte parent</Link> pour suivre sa scolarité.</p>
        </div>
        <ul className="hero-card" aria-label="Ce que l’on trouve sur la plateforme">
          {FEATURES.map((f) => (
            <li key={f.title}>
              <Icon name={f.icon} />
              <div><strong>{f.title}</strong><span>{f.text}</span></div>
            </li>
          ))}
        </ul>
      </section>

      <section className="landing-section">
        <h2>De la CI au Master</h2>
        <div className="levels">
          {LEVELS.map((l) => (
            <div key={l.cycle} className="level">
              <h3>{l.cycle}</h3>
              <p>{l.classes}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="landing-section alt">
        <h2>Comment ça marche ?</h2>
        <ol className="steps">
          {STEPS.map((s) => (
            <li key={s.n}>
              <span className="step-n">{s.n}</span>
              <h3>{s.title}</h3>
              <p>{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="landing-section">
        <div className="callout">
          <div>
            <h2>Vous voulez transmettre ?</h2>
            <p>
              Enseignant, professeur, étudiant ou professionnel : donnez quelques heures par semaine, quand vous êtes disponible.
              Proposez votre candidature, l’équipe vous affecte aux classes et matières qui vous correspondent.
            </p>
          </div>
          <Link to="/inscription?profil=intervenant" className="btn btn-primary btn-lg">Devenir intervenant</Link>
        </div>
      </section>

      </main>

      <footer className="landing-foot">
        <Logo />
        <p>Plateforme éducative communautaire · Données des élèves protégées et réservées à l’accompagnement scolaire.</p>
        <nav className="social" aria-label="Réseaux sociaux">
          {SOCIAL.map((x, i) => (
            <a key={x.name} href={x.url} target="_blank" rel="noopener noreferrer" className="social-link" title={x.name} aria-label={x.name}
              style={{ ['--brand' as string]: x.color, ['--i' as string]: i }}>
              <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path d={x.icon} fill="currentColor" /></svg>
            </a>
          ))}
        </nav>
        <p className="small">© {new Date().getFullYear()} Khoulé Éducation · <Link to="/confidentialite">Confidentialité et protection des mineurs</Link></p>
      </footer>
    </div>
  );
}
