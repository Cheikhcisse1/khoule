import { usePageTitle } from '../components/ui';
import { Link } from 'react-router';
import { Logo } from '../components/Logo';

// Politique de confidentialité : chaque phrase décrit ce que fait réellement la plateforme
// (règles d'accès RLS, Edge Functions, durées de conservation). À tenir à jour à chaque évolution.
// Si le sens change, changer aussi PRIVACY_VERSION (lib/family.ts) : elle est enregistrée avec l'accord des parents.
const UPDATED = '24 décembre 2026';

export function PrivacyPage() {
  usePageTitle('Confidentialité et protection des mineurs');

  return (
    <div className="legal">
      <header className="legal-top">
        <Link to="/" aria-label="Retour à l’accueil"><Logo /></Link>
        <Link to="/inscription" className="btn btn-primary">Créer un compte</Link>
      </header>

      <main className="legal-body">
        <h1>Confidentialité et protection des mineurs</h1>
        <p className="muted">Dernière mise à jour : {UPDATED}</p>

        <p>
          Khoulé Éducation accompagne des élèves, souvent mineurs, de la CI à la Terminale, et des étudiants du supérieur.
          Cette page explique simplement quelles données nous utilisons, pourquoi, qui peut les voir et comment exercer vos droits.
          Elle s’applique dans le cadre de la loi sénégalaise n° 2008-12 du 25 janvier 2008 sur la protection des données à caractère
          personnel, sous le contrôle de la Commission de protection des données personnelles (CDP).
        </p>

        <h2>1. Les données que nous utilisons</h2>
        <ul>
          <li><strong>Compte</strong> : prénom, nom, adresse e-mail, rôle (élève, étudiant, parent, intervenant, responsable d’établissement, administration).</li>
          <li><strong>Parent</strong> : l’enfant ou les enfants auxquels il est relié, son lien avec eux et l’accord qu’il donne ou retire dans son espace.</li>
          <li><strong>Élève</strong> : classe ou filière, établissement s’il en a choisi un, année de naissance et téléphone (facultatifs),
            nom, lien, téléphone et e-mail du parent ou tuteur, accord du parent (avec sa date).</li>
          <li><strong>Intervenant</strong> : niveau d’études, spécialité, expérience, téléphone.</li>
          <li><strong>Vie scolaire</strong> : inscriptions aux cours, devoirs rendus (texte, photos, fichiers), corrections et notes,
            progression dans les leçons, réponses et résultats aux quiz, présences, observations de l’établissement, bulletins.</li>
          <li><strong>Échanges</strong> : questions et réponses, messages, conversations avec l’assistant IA, signalements envoyés à l’administration.</li>
          <li><strong>Favoris</strong> : les cours et documents que vous mettez de côté.</li>
        </ul>
        <p>Nous ne vendons aucune donnée, n’affichons aucune publicité et n’utilisons aucun outil de mesure d’audience.</p>

        <h2>2. Pourquoi</h2>
        <p>
          Uniquement pour organiser le soutien scolaire : donner accès aux bons cours, permettre aux intervenants de corriger
          et de suivre la progression, prévenir l’élève et sa famille, et permettre à l’établissement de faire l’appel et les bulletins.
        </p>

        <h2>3. Les mineurs</h2>
        <ul>
          <li>Chaque compte élève est vérifié et validé par l’administration ou par la direction de son établissement avant d’accéder aux cours.</li>
          <li>L’accord du parent ou du tuteur est demandé à l’inscription et enregistré avec sa date.</li>
          <li>Un compte de parent n’est relié à un élève qu’avec un code remis par l’établissement ou l’administration, valable 7 jours et une seule fois.
            Un élève majeur ou un étudiant du supérieur doit en plus accepter, et peut arrêter ce suivi quand il veut.</li>
          <li>Un élève ne peut pas écrire en privé à un autre élève : la messagerie privée relie l’élève à ses intervenants et à l’administration.</li>
          <li>Les intervenants voient le nom de leurs élèves et leur travail, mais <strong>pas</strong> leur téléphone, leur année de naissance
            ni les coordonnées de leurs parents.</li>
        </ul>

        <h2>4. Qui peut voir quoi</h2>
        <ul>
          <li><strong>L’élève</strong> voit ses propres données, ses notes, ses présences et ses échanges.</li>
          <li><strong>Ses intervenants</strong> voient, pour leurs cours seulement : nom, devoirs rendus, notes, réponses aux quiz, progression et présences.</li>
          <li><strong>La direction de son établissement</strong> (s’il en a choisi un) voit sa fiche, ses notes, ses présences et rédige les observations.
            Ces observations ne sont visibles que de l’établissement et de l’administration, sauf celles que l’établissement choisit de partager
            avec les parents reliés.</li>
          <li><strong>Un parent relié</strong> voit, pour son enfant seulement : classe, établissement, notes, devoirs à rendre, présences, prochaines séances et
            observations partagées. Il ne voit <strong>jamais</strong> ses messages, ses questions, ses échanges avec l’assistant ni ses vidéos regardées.
            L’élève voit dans son profil qui le suit. L’accès s’arrête dès que le lien est retiré.</li>
          <li><strong>Un signal « À accompagner »</strong> est calculé quand la moyenne des cinq derniers travaux notés dans une matière passe sous un seuil
            (10/20 à partir de trois travaux, sauf réglage différent de l’administration). Il est montré aux intervenants pour leurs cours, à la direction de l’établissement et à l’administration, pour qu’ils
            proposent une aide. Il n’est pas enregistré, n’entraîne aucune décision automatique et disparaît quand les résultats remontent. Le parent ne le voit pas.</li>
          <li><strong>Des rappels automatiques</strong> peuvent être activés par l’administration : devoir à rendre, longue absence de la plateforme (l’élève,
            puis son enseignant), résultats fragiles (l’enseignant seulement). Ils arrivent dans les notifications du site et ne décident de rien.</li>
          <li><strong>L’administration de Khoulé Éducation</strong> a accès à l’ensemble pour gérer la plateforme ; son compte est protégé
            par une vérification en deux étapes. Exception : elle ne lit une conversation privée que pour les messages qui ont été signalés.</li>
          <li><strong>Vos favoris</strong> ne sont affichés qu’à vous. Votre page « Mon activité récente » est construite à partir de votre travail
            (leçons, devoirs, quiz, questions) : aucun suivi supplémentaire n’est enregistré pour l’afficher.</li>
          <li><strong>L’historique de vos vidéos</strong> (position de lecture, temps regardé) n’est visible que de vous. Les intervenants et
            l’administration ne voient que des totaux par vidéo, sans nom. Vous pouvez l’effacer dans « Cours vidéo », « Mon suivi ».</li>
          <li><strong>Un signalement</strong> n’est lu que par l’administration ; ni l’auteur du contenu ni l’intervenant n’en sont informés.</li>
          <li><strong>Les décisions sur votre inscription</strong> (demande de précision, validation, refus, suspension) sont gardées avec leur motif, leur date
            et leur auteur. Vous lisez le motif, l’administration aussi ; un établissement ne voit que ses propres décisions.</li>
          <li><strong>Un journal</strong> enregistre les opérations sensibles : changements de rôle, de statut ou d’équipe, modification des
            coordonnées du responsable légal, liens et accords des parents, réglage des rappels, notes modifiées ou supprimées, comptes et cours supprimés, sauvegardes, et ouverture de la fiche d’un élève par
            l’administration. Il indique qui a agi, quand et sur quel compte, sans recopier la note ni les coordonnées. Il est lu par le super administrateur ;
            un administrateur n’y voit que ses propres actions, et une direction ce qui concerne son établissement. Personne ne peut le modifier depuis la plateforme.</li>
        </ul>
        <p>Ces règles sont appliquées directement par la base de données (« Row Level Security ») et vérifiées par des tests automatiques.</p>

        <h2>5. L’assistant d’intelligence artificielle</h2>
        <ul>
          <li>Les questions posées à l’assistant, et les copies que l’intervenant fait pré-corriger, sont envoyées au service d’IA
            <strong> Groq</strong> (États-Unis) pour produire une réponse.</li>
          <li>Avant l’envoi, nous masquons automatiquement les adresses e-mail, les numéros de téléphone et le nom de l’élève dans le texte.
            Les photos de copies ne peuvent pas être masquées : l’intervenant décide s’il les fait lire par l’IA.</li>
          <li>Les données des élèves ne sont jamais envoyées au service de secours (Google Gemini), sauf activation expresse par l’administration.</li>
          <li>Pour répondre, l’assistant cherche d’abord dans les leçons et documents de la plateforme que <em>vous</em> avez le droit de lire,
            et cite les passages utilisés. Cette recherche est faite chez notre hébergeur (Supabase), sans service extérieur ;
            seuls les passages retenus (contenus de cours, pas de données personnelles) accompagnent la question envoyée à l’IA.</li>
          <li>L’assistant peut se tromper : une note proposée par l’IA n’est jamais transmise sans validation de l’intervenant.</li>
          <li>L’historique des conversations est visible de son auteur et de l’administration, peut être effacé à tout moment par son auteur,
            et est supprimé automatiquement après 90 jours.</li>
        </ul>

        <h2>6. Où sont les données, et pour combien de temps</h2>
        <ul>
          <li>Base de données et fichiers : <strong>Supabase</strong>, hébergement à Paris (Union européenne), chiffré en transit.</li>
          <li>Site : <strong>Vercel</strong> (distribution des pages, sans accès aux données des comptes).</li>
          <li>Comptes et contenus scolaires : conservés tant que le compte existe. La suppression d’un compte par l’administration
            efface ses données et ses fichiers personnels.</li>
          <li>Historique de l’assistant IA : 90 jours. Compteurs d’utilisation de l’IA par personne : 30 jours ; ensuite,
            seulement des totaux par jour, sans nom.</li>
          <li>Liens avec les parents et accords donnés, même retirés : tant que le compte de l’élève existe.
            Rappels déjà envoyés : 400 jours, pour ne pas les répéter.</li>
          <li>Signalements traités : 12 mois.</li>
          <li>Décisions sur votre inscription et classes suivies chaque année : tant que le compte existe.</li>
          <li>Journal des opérations sensibles : 24 mois. Après la suppression d’un compte, il n’y reste aucun nom, seulement un identifiant technique.</li>
        </ul>

        <h2>7. Autres services utilisés</h2>
        <ul>
          <li><strong>Visioconférence</strong> : les cours en direct s’ouvrent sur Jitsi Meet (meet.jit.si) ou le lien choisi par l’intervenant.</li>
          <li><strong>Polices et icônes</strong> : fournies par le site lui-même, sans appel à Google.</li>
          <li><strong>Vérification des mots de passe</strong> : à l’inscription, seuls les 5 premiers caractères d’une empreinte du mot de passe
            sont envoyés au service Pwned Passwords pour refuser les mots de passe déjà piratés ; le mot de passe lui-même ne quitte jamais votre appareil.</li>
          <li><strong>Vidéos</strong> : les vidéos YouTube intégrées utilisent le mode « sans cookie ». Le lecteur n’est chargé qu’après avoir appuyé sur Lecture,
            mais les miniatures viennent des serveurs de Google, qui reçoivent donc votre adresse IP. Les vidéos envoyées par les intervenants sont
            hébergées chez notre hébergeur, dans un espace privé.</li>
        </ul>

        <h2>8. Vos droits</h2>
        <p>
          Vous pouvez demander à consulter, corriger ou supprimer vos données, ou celles de votre enfant mineur, et retirer votre accord.
          La plupart des informations se corrigent directement dans la page « Mon profil ». Pour toute autre demande, écrivez à
          l’administration depuis la messagerie de la plateforme ou par les contacts indiqués en bas de la page d’accueil.
          Vous pouvez aussi saisir la CDP (Commission de protection des données personnelles du Sénégal).
        </p>

        <p className="legal-back"><Link to="/">← Retour à l’accueil</Link></p>
      </main>
    </div>
  );
}
