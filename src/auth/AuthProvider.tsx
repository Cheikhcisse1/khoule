import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import type { Instructor, Profile, Student } from '../lib/types';

interface AuthState {
  session: Session | null;
  profile: Profile | null;
  student: Student | null;
  instructor: Instructor | null;
  loading: boolean;
  /** Vérification en deux étapes activée mais code pas encore saisi pour cette session */
  mfaRequired: boolean;
  /** Administrateur qui n'a pas encore activé la vérification en deux étapes (obligatoire pour ce rôle) */
  mfaMissing: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [student, setStudent] = useState<Student | null>(null);
  const [instructor, setInstructor] = useState<Instructor | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [mfaMissing, setMfaMissing] = useState(false);
  const [loading, setLoading] = useState(true);

  const loadProfile = useCallback(async (s: Session | null) => {
    if (!s) {
      setProfile(null);
      setStudent(null);
      setInstructor(null);
      setMfaRequired(false);
      setMfaMissing(false);
      return;
    }
    const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    const codeAsked = Boolean(aal && aal.nextLevel === 'aal2' && aal.currentLevel !== 'aal2');
    setMfaRequired(codeAsked);
    const uid = s.user.id;
    const { data: p } = await supabase.from('profiles').select('*').eq('id', uid).maybeSingle();
    let missing = false;
    if (p?.role === 'admin' && aal?.nextLevel !== 'aal2') {
      // La session peut dater d'avant l'activation faite sur un autre appareil : on demande au serveur.
      // Sans réponse (réseau coupé), on ne conclut rien.
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const enrolled = factors?.all.some((f) => f.status === 'verified');
      missing = Boolean(factors && !enrolled);
      if (enrolled) setMfaRequired(true);
    }
    setMfaMissing(missing);
    setProfile(p as Profile | null);
    if (p?.role === 'student') {
      const { data } = await supabase.from('students').select('*').eq('profile_id', uid).maybeSingle();
      setStudent(data as Student | null);
      setInstructor(null);
    } else if (p?.role === 'instructor') {
      const { data } = await supabase.from('instructors').select('*').eq('profile_id', uid).maybeSingle();
      setInstructor(data as Instructor | null);
      setStudent(null);
    } else {
      setStudent(null);
      setInstructor(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    supabase.auth.getSession().then(async ({ data }) => {
      if (!active) return;
      setSession(data.session);
      await loadProfile(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (['SIGNED_IN', 'SIGNED_OUT', 'USER_UPDATED', 'MFA_CHALLENGE_VERIFIED'].includes(event)) {
        // différé pour ne pas bloquer le callback d'auth (recommandation supabase-js)
        setTimeout(() => {
          void loadProfile(s).finally(() => setLoading(false));
        }, 0);
      }
    });
    return () => {
      active = false;
      sub.subscription.unsubscribe();
    };
  }, [loadProfile]);

  const refresh = useCallback(() => loadProfile(session), [loadProfile, session]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
    setSession(null);
    await loadProfile(null);
  }, [loadProfile]);

  return (
    <AuthContext.Provider value={{ session, profile, student, instructor, loading, mfaRequired, mfaMissing, refresh, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth doit être utilisé dans <AuthProvider>');
  return ctx;
}

/** Accueil de chaque profil. */
export function homeFor(profile: Profile | null): string {
  if (!profile) return '/connexion';
  if (profile.status === 'suspended') return '/compte-suspendu';
  if (profile.role === 'admin') return '/admin';
  if (profile.role === 'instructor') return profile.status === 'active' ? '/intervenant' : '/candidature';
  if (profile.role === 'parent') return profile.status === 'active' ? '/parent' : '/compte-suspendu';
  return profile.status === 'active' ? '/eleve' : '/en-attente';
}
