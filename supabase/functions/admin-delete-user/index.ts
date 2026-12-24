// Edge Function : suppression définitive d'un compte (auth + données en cascade + fichiers personnels).
// La clé service_role reste côté serveur (variable fournie automatiquement par Supabase).
import { createClient } from 'npm:@supabase/supabase-js@2.45.4';

// Mêmes origines autorisées que les autres fonctions (plus de CORS « * »)
const ALLOWED = ['https://khoule-education.vercel.app', 'http://localhost:5173', 'http://127.0.0.1:5173'];
const cors = (origin: string | null) => ({
  'Access-Control-Allow-Origin': origin && ALLOWED.includes(origin) ? origin : ALLOWED[0],
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
});

Deno.serve(async (req) => {
  const h = cors(req.headers.get('origin'));
  if (req.method === 'OPTIONS') return new Response('ok', { headers: h });
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...h, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    // 1. Vérifier que l'appelant est un administrateur actif (avec SON jeton, 2FA comprise)
    const caller = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, {
      global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
    });
    const { data: isAdmin, error: roleError } = await caller.rpc('is_admin');
    if (roleError || !isAdmin) return json({ error: 'Accès refusé' }, 403);

    const { user_id } = await req.json().catch(() => ({}));
    if (typeof user_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(user_id)) return json({ error: 'user_id manquant' }, 400);
    const { data: me } = await caller.auth.getUser();
    if (!me.user) return json({ error: 'Accès refusé' }, 403);
    if (me.user.id === user_id) return json({ error: 'Impossible de supprimer son propre compte' }, 400);

    // 2. Supprimer avec la clé service (cascade sur profiles → données liées)
    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
    // Compte administrateur : la base refuse sa suppression directe. À vérifier AVANT d'effacer ses fichiers.
    const { data: block, error: blockError } = await admin.rpc('account_delete_block', { p_user: user_id });
    if (blockError) throw blockError;
    if (block) return json({ error: block }, 400);
    // Au journal d'abord, avec son auteur : pas de suppression sans trace
    const log = async (action: string) => {
      const { error } = await admin.rpc('audit_service', { p_actor: me.user!.id, p_action: action, p_person: user_id });
      if (error) throw error;
    };
    await log('account.delete');
    const removeFolder = async (bucket: string, folder: string): Promise<void> => {
      const { data: entries } = await admin.storage.from(bucket).list(folder, { limit: 1000 });
      const files = (entries ?? []).filter((e) => e.id).map((e) => `${folder}/${e.name}`);
      if (files.length) await admin.storage.from(bucket).remove(files);
      for (const sub of (entries ?? []).filter((e) => !e.id)) await removeFolder(bucket, `${folder}/${sub.name}`);
    };
    // Fichiers personnels : copies ({user_id}/{devoir}/…), photo de profil ({user_id}/…)
    // et copies annotées rendues par l'intervenant (corrections/{id de la copie}/…).
    const { data: subs } = await admin.from('submissions').select('id').eq('student_id', user_id);
    for (const s of subs ?? []) await removeFolder('corrections', s.id);
    await removeFolder('submissions', user_id);
    await removeFolder('avatars', user_id);
    // Les supports de cours et les annales déposés restent (ils servent aux élèves) ; leur auteur devient anonyme.
    const { error } = await admin.auth.admin.deleteUser(user_id);
    if (error) {
      await log('account.delete_failed');
      return json({ error: error.message }, 400);
    }
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: 'Erreur serveur' }, 500);
  }
});
