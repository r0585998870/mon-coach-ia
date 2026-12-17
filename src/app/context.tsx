import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session as AuthSession, SupabaseClient } from '@supabase/supabase-js';
import { LocalDB, SessionStore } from '../db/local';
import { SyncEngine, type SyncReport } from '../sync/engine';
import { getClient, loadConfig, SupabaseMediaRemote, SupabaseProvider, type BackendConfig } from '../backend/supabase';
import { MediaStore } from '../db/media';
import { MediaSync, type MediaReport } from '../sync/media';

export const LOCAL_USER = 'local';

export interface SyncStatus {
  running: boolean;
  lastReport: SyncReport | null;
  mediaReport: MediaReport | null;
  lastSyncAt: string | null;
}

interface AppCtx {
  config: BackendConfig | null;
  setConfig: (c: BackendConfig | null) => void;
  sb: SupabaseClient | null;
  authSession: AuthSession | null;
  authReady: boolean;
  /** Compte actif : UUID Supabase, ou "local" en mode sans compte. */
  userId: string | null;
  email: string | null;
  localMode: boolean;
  wantsLocal: boolean;
  setLocalMode: (v: boolean) => void;
  store: SessionStore;
  media: MediaStore;
  mediaSync: MediaSync | null;
  online: boolean;
  sync: SyncStatus;
  runSync: () => Promise<SyncReport | null>;
  engine: SyncEngine | null;
  provider: SupabaseProvider | null;
}

const Ctx = createContext<AppCtx | null>(null);
const db = new LocalDB();
const store = new SessionStore(db);
const media = new MediaStore(db);

export function AppProvider({ children }: { children: ReactNode }) {
  const [config, setConfigState] = useState<BackendConfig | null>(() => loadConfig());
  const [authSession, setAuthSession] = useState<AuthSession | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [localMode, setLocalModeState] = useState(() => localStorage.getItem('mci-local-mode') === '1');
  const [online, setOnline] = useState(() => navigator.onLine);
  const [sync, setSync] = useState<SyncStatus>({ running: false, lastReport: null, mediaReport: null, lastSyncAt: null });

  const sb = useMemo(() => (config ? getClient(config) : null), [config]);

  const setConfig = useCallback((c: BackendConfig | null) => {
    setConfigState(c);
  }, []);

  const setLocalMode = useCallback((v: boolean) => {
    localStorage.setItem('mci-local-mode', v ? '1' : '0');
    setLocalModeState(v);
  }, []);

  // Session d'authentification (conservée sur l'appareil, utilisable hors ligne)
  useEffect(() => {
    if (!sb) {
      setAuthSession(null);
      setAuthReady(true);
      return;
    }
    let alive = true;
    sb.auth.getSession().then(({ data }) => {
      if (!alive) return;
      setAuthSession(data.session);
      setAuthReady(true);
    });
    const { data: sub } = sb.auth.onAuthStateChange((_e, s) => setAuthSession(s));
    return () => {
      alive = false;
      sub.subscription.unsubscribe();
    };
  }, [sb]);

  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  const userId = authSession?.user.id ?? (localMode || !config ? LOCAL_USER : null);
  const email = authSession?.user.email ?? null;

  const provider = useMemo(() => (sb && authSession ? new SupabaseProvider(sb) : null), [sb, authSession?.user.id]);
  const engine = useMemo(
    () => (provider && authSession ? new SyncEngine(store, provider, authSession.user.id) : null),
    [provider, authSession?.user.id]
  );

  useEffect(() => {
    if (!userId) return;
    store.getMeta<string | null>(`lastSync:${userId}`, null).then((v) => setSync((s) => ({ ...s, lastSyncAt: v })));
  }, [userId]);

  const mediaSync = useMemo(
    () => (sb && authSession ? new MediaSync(db, new SupabaseMediaRemote(sb), authSession.user.id) : null),
    [sb, authSession?.user.id]
  );

  const engineRef = useRef(engine);
  engineRef.current = engine;
  const mediaRef = useRef(mediaSync);
  mediaRef.current = mediaSync;

  const runSync = useCallback(async () => {
    const e = engineRef.current;
    if (!e) return null;
    setSync((s) => ({ ...s, running: true }));
    const report = await e.sync();
    // Les photos et notes vocales partent après les séances (une photo dépend de sa séance)
    const mediaReport = !report.offline && mediaRef.current ? await mediaRef.current.sync() : null;
    const lastSyncAt = report.offline ? null : new Date().toISOString();
    setSync((s) => ({ running: false, lastReport: report, mediaReport: mediaReport ?? s.mediaReport, lastSyncAt: lastSyncAt ?? s.lastSyncAt }));
    return report;
  }, []);

  // Déclencheurs : démarrage, retour du réseau, retour au premier plan, puis toutes les 2 minutes
  useEffect(() => {
    if (!engine) return;
    runSync();
    const onVisible = () => document.visibilityState === 'visible' && runSync();
    window.addEventListener('online', runSync);
    document.addEventListener('visibilitychange', onVisible);
    const t = window.setInterval(() => navigator.onLine && runSync(), 120_000);
    return () => {
      window.removeEventListener('online', runSync);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(t);
    };
  }, [engine, runSync]);

  const value: AppCtx = {
    config,
    setConfig,
    sb,
    authSession,
    authReady,
    userId,
    email,
    localMode: !authSession,
    wantsLocal: localMode,
    setLocalMode,
    store,
    media,
    mediaSync,
    online,
    sync,
    runSync,
    engine,
    provider
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp() {
  const c = useContext(Ctx);
  if (!c) throw new Error('AppProvider manquant');
  return c;
}

export function useRoute(): [string, (to: string) => void] {
  const [hash, setHash] = useState(() => window.location.hash.slice(1) || '/');
  useEffect(() => {
    const f = () => {
      setHash(window.location.hash.slice(1) || '/');
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  const go = useCallback((to: string) => {
    window.location.hash = to;
  }, []);
  return [hash, go];
}
