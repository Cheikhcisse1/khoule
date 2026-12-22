// Icônes Material Symbols embarquées dans la police du site (index.html la demande avec cette seule liste,
// voir vite.config.ts). Pour utiliser une nouvelle icône, l'ajouter ici : https://fonts.google.com/icons
export const ICONS = [
  'account_circle', 'alarm', 'apartment', 'assignment', 'assignment_ind', 'attach_file', 'badge', 'bolt', 'calendar_month', 'call',
  'campaign', 'celebration', 'category', 'chat', 'close', 'cloud_off', 'co_present', 'dashboard', 'delete', 'description', 'download',
  'edit', 'edit_note', 'event_available', 'event_busy', 'event_note', 'explore', 'fact_check', 'flag', 'folder_open', 'group', 'help',
  'history_edu', 'home', 'hourglass_top', 'how_to_reg', 'image', 'inbox', 'insights', 'lightbulb', 'link', 'location_on', 'lock',
  'logout', 'menu', 'menu_book', 'movie', 'notifications', 'person_add', 'picture_as_pdf', 'push_pin', 'quiz', 'schedule', 'school',
  'search', 'sensors', 'settings', 'shield', 'smart_toy', 'star', 'sticky_note_2', 'stop_circle', 'task_alt', 'upload_file',
  'videocam', 'warning',
] as const;

export type IconName = typeof ICONS[number];
