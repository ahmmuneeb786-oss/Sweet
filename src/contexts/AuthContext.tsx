import { createContext, useContext, useEffect, useRef, useState, ReactNode } from 'react';
import { User, Session } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { resetChatsReady } from '../hooks/useChatsReady';
import { localDB } from '../db';
import { PermissionManager } from '../services/PermissionManager';
import { wipeAllKeys } from '../lib/e2e/keyring';

interface Profile {
  id: string;
  username: string | null;
  display_name: string;
  bio: string;
  avatar_url: string | null;
  last_seen: string;
  is_online: boolean;
  created_at: string;
}

interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  session: Session | null;
  loading: boolean;
  signOut: () => Promise<void>;
  updateProfile: (updates: Partial<Profile>) => Promise<{ error: Error | null }>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  // Guards against a stale profile fetch clobbering a newer one (e.g. the
  // reconnect reload racing a SIGNED_IN reload). Only the latest-issued call
  // is allowed to write state, whichever network response lands last.
  // Sign-up and login are Sweet ID only (src/lib/sweetId); the sweet-id server
  // creates the profile rows before a session exists.
  const profileLoadSeq = useRef(0);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        loadProfile(session.user.id);
      } else {
        setLoading(false);
        // Nobody signed in here — make sure no account's notifications still
        // arrive (covers sign-outs that couldn't clean up: old app version,
        // offline, expired session).
        void PermissionManager.releaseThisDevice();
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      setSession(session);

      // TOKEN_REFRESHED fires constantly — notably on every tab refocus,
      // since Supabase silently re-validates the session then. It hands us
      // a brand-new `user` object for the SAME account every time. Keeping
      // the same reference when the id hasn't changed stops that churn
      // from cascading into every effect elsewhere that depends on `user`
      // (this is what was re-triggering the loading screen on tab switch).
      setUser(prevUser => (prevUser?.id === session?.user?.id ? prevUser : session?.user ?? null));

      if (!session?.user) {
        setProfile(null);
        setLoading(false);
        // Session ended (sign-out, or it expired and couldn't refresh).
        if (event === 'SIGNED_OUT') void PermissionManager.releaseThisDevice();
        return;
      }

      // Only these events represent an actual identity/profile change worth
      // a re-fetch. Re-loading the whole profile on every token refresh was
      // wasted network calls AND handed out a new `profile` object each
      // time, which had its own knock-on re-render effects.
      if (event === 'SIGNED_IN' || event === 'USER_UPDATED' || event === 'INITIAL_SESSION') {
        loadProfile(session.user.id);
        updateOnlineStatus(true);
      } else {
        // A no-op event (e.g. TOKEN_REFRESHED) for an already-known session —
        // nothing changed, so make sure we're not left stuck on `loading`.
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Re-pull the user's own profile the moment the connection returns —
  // Supabase auth events don't reliably fire on a plain network reconnect, so
  // without this a profile edited elsewhere (or a stale local one) wouldn't
  // refresh until the next sign-in. Pairs with ChatList/ChatWindow's own
  // reconnect refetches so the whole app catches up on reconnect.
  useEffect(() => {
    if (!user?.id) return;
    const onReconnect = () => {
      loadProfile(user.id);
      updateOnlineStatus(true);
    };
    window.addEventListener('online', onReconnect);
    return () => window.removeEventListener('online', onReconnect);
  }, [user?.id]);

  async function loadProfile(userId: string) {
    const seq = ++profileLoadSeq.current;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) throw error;
      // Only apply if this is still the most recent load — a slower, older
      // fetch (e.g. the pre-insert SIGNED_IN one that returns null) must not
      // overwrite a newer real profile that already landed.
      if (seq === profileLoadSeq.current) setProfile(data);
    } catch (error) {
      console.error('Error loading profile:', error);
      // Offline (or the server can't be reached): use the copy saved on this
      // device, so the app still opens without internet. Without this the
      // start screen waited forever for a profile (OPEN_PROBLEMS #9).
      try {
        const cached = await localDB.getUserProfile(userId);
        if (cached && seq === profileLoadSeq.current) {
          setProfile((prev) => prev ?? {
            id: cached.id,
            username: cached.username || null,
            display_name: cached.display_name,
            bio: cached.bio ?? '',
            avatar_url: cached.avatar_url,
            last_seen: cached.cached_at,
            is_online: false,
            created_at: cached.created_at ?? cached.cached_at,
          });
        }
      } catch {
        /* nothing cached: the normal error path */
      }
    } finally {
      if (seq === profileLoadSeq.current) setLoading(false);
    }
  }

  async function updateOnlineStatus(isOnline: boolean) {
    if (!user) return;

    try {
      // We still update the DB so we know the LAST time they were seen
      // but we don't rely on this for the "Green Dot" anymore
      await supabase
        .from('profiles')
        .update({
          is_online: isOnline,
          last_seen: new Date().toISOString()
        })
        .eq('id', user.id);
    } catch (error) {
      console.error('Error updating online status:', error);
    }
  }


  async function signOut() {
    if (user) {
      await updateOnlineStatus(false);
      // While still signed in (the RPC needs the session): stop this device
      // getting this account's notifications after sign-out.
      await PermissionManager.forgetDeviceOnServer();
    }
    resetChatsReady();
    wipeAllKeys(); // encrypted-chat keys held in memory
    // 'local' = sign out THIS device only. The default ('global') ended every
    // session of the account, so logging out on a computer logged the phone
    // out too.
    await supabase.auth.signOut({ scope: 'local' });

    // Wipe the local cache AFTER sign-out succeeds — chats/messages/profiles
    // in localDB aren't scoped per-account, so leaving them would let the
    // next account signed in on this device see the previous account's
    // cached chats and messages. Best-effort: a Dexie failure here shouldn't
    // block the sign-out itself, which has already completed.
    try {
      await localDB.clearAllLocalData();
    } catch (err) {
      console.error('Failed to clear local cache on sign out:', err);
    }
  }

  async function updateProfile(updates: Partial<Profile>) {
    if (!user) return { error: new Error('No user logged in') };

    try {
      const { error } = await supabase
        .from('profiles')
        .update(updates)
        .eq('id', user.id);

      if (error) throw error;

      setProfile(prev => prev ? { ...prev, ...updates } : null);
      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  }

  // Online presence lives in hooks/usePresence (one shared 'online-users'
  // channel) and last_seen freshness in hooks/useHeartbeat — both mounted
  // once in App.tsx. Don't open another presence channel here.

  const value = {
    user,
    profile,
    session,
    loading,
    signOut,
    updateProfile
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}