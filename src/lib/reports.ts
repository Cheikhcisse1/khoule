export type ReportKind = 'question' | 'answer' | 'message' | 'lesson' | 'material' | 'library' | 'quiz' | 'video';

export const REPORT_REASONS: Record<string, string> = {
  inapproprie: 'Contenu choquant ou inapproprié',
  harcelement: 'Harcèlement, menace ou moquerie',
  donnees_personnelles: 'Informations personnelles (téléphone, adresse, photo…)',
  erreur: 'Erreur dans un cours, un document ou un quiz',
  droits: 'Document copié sans autorisation',
  autre: 'Autre raison',
};

export const REPORT_KIND: Record<ReportKind, string> = {
  question: 'Question', answer: 'Réponse', message: 'Message', lesson: 'Leçon', material: 'Support de cours',
  library: 'Document', quiz: 'Quiz', video: 'Vidéo',
};
