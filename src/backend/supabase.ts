import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { PushResult, RemoteProvider, ServerSession, SessionData } from '../lib/types';
import { NetworkError } from '../lib/types';

export interface BackendConfig {
  url: string;
  anonKey: string;
}

const CONFIG_KEY = 'mci-backend-config';

/** Configuration : variables de build (VITE_*) ou saisie dans les Réglages (stockée sur l'appareil). */
export function loadConfig(): BackendConfig | null {
  const envUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY) as string | undefined;
  if (envUrl && envKey && !envUrl.includes('VOTRE-PROJET')) return { url: envUrl, anonKey: envKey };
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) return JSON.parse(raw) as BackendConfig;
  } catch {
    /* stockage indisponible */
  }
  return null;
}

export function configFromEnv(): boolean {
  return Boolean(import.meta.env.VITE_SUPABASE_URL && !String(import.meta.env.VITE_SUPABASE_URL).includes('VOTRE-PROJET'));
}

export function saveConfig(cfg: BackendConfig | null) {
  if (cfg) localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg));
  else localStorage.removeItem(CONFIG_KEY);
}

/** Refuse explicitement une clé secrète (service_role) collée par erreur. */
export function validateConfig(cfg: BackendConfig): string | null {
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.(co|in)\/?$/i.test(cfg.url.trim()) && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/.test(cfg.url.trim()))
    return "L'adresse doit ressembler à https://xxxx.supabase.co";
  const key = cfg.anonKey.trim();
  if (key.startsWith('sb_secret_')) return 'Ceci est une clé SECRÈTE : ne la mettez jamais dans l’application. Utilisez la clé « publishable » / « anon ».';
  if (key.split('.').length === 3) {
    try {
      const payload = JSON.parse(atob(key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      if (payload.role === 'service_role') return 'Ceci est la clé « service_role » (secrète). Utilisez la clé « anon ».';
    } catch {
      return 'Clé illisible.';
    }
  } else if (!key.startsWith('sb_publishable_')) {
    return 'Clé non reconnue : copiez la clé « anon public » ou « publishable ».';
  }
  return null;
}

let client: SupabaseClient | null = null;
let clientCfg: string | null = null;

export function getClient(cfg: BackendConfig): SupabaseClient {
  const sig = cfg.url + cfg.anonKey;
  if (!client || clientCfg !== sig) {
    client = createClient(cfg.url.trim(), cfg.anonKey.trim(), {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: 'mci-auth' }
    });
    clientCfg = sig;
  }
  return client;
}

function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const msg = String((e as any)?.message ?? e ?? '');
  return /Failed to fetch|NetworkError|Load failed|fetch failed|network/i.test(msg);
}

function wrap(error: any): never {
  if (isNetworkError(error)) throw new NetworkError();
  const code = error?.code ? ` (${error.code})` : '';
  throw new Error((error?.message ?? 'Erreur serveur') + code);
}

export class SupabaseProvider implements RemoteProvider {
  constructor(private sb: SupabaseClient) {}

  async pushSession(data: SessionData, baseVersion: number, opId: string): Promise<PushResult> {
    try {
      const { data: res, error } = await this.sb.rpc('push_session', {
        p_session: data,
        p_base_version: baseVersion,
        p_op_id: opId
      });
      if (error) wrap(error);
      return res as PushResult;
    } catch (e) {
      if (e instanceof NetworkError) throw e;
      if (isNetworkError(e)) throw new NetworkError();
      throw e;
    }
  }

  async pullSessions(since: number, limit: number): Promise<ServerSession[]> {
    try {
      const { data, error } = await this.sb.rpc('pull_sessions', { p_since: since, p_limit: limit });
      if (error) wrap(error);
      return (data ?? []) as ServerSession[];
    } catch (e) {
      if (e instanceof NetworkError) throw e;
      if (isNetworkError(e)) throw new NetworkError();
      throw e;
    }
  }

  async fetchRevisions(sessionId: string) {
    const { data, error } = await this.sb
      .from('session_revisions')
      .select('version, changed_at, snapshot')
      .eq('session_id', sessionId)
      .order('version', { ascending: false });
    if (error) wrap(error);
    return data ?? [];
  }
}
