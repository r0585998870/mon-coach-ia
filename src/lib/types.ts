export type DeviceType = 'compex_sp8' | 'emotion_ihome' | 'velo' | 'tapis' | 'autre';

export type MetricSource = 'manual' | 'photo_ocr' | 'ai' | 'import';

export interface Metric {
  metric_key: string;
  value_numeric: number | null;
  value_text: string | null;
  unit: string | null;
  channel_or_electrode: string | null;
  source: MetricSource;
  confirmed: boolean;
}

export interface MuscleLink {
  muscle_code: string;
  relation: 'direct' | 'possible';
  confidence: number | null;
}

/** Contenu métier d'une séance (ce que l'utilisateur saisit). */
export interface SessionData {
  id: string;
  device_type: DeviceType;
  started_at: string; // ISO 8601
  duration_seconds: number | null;
  program_name: string | null;
  objective: string | null;
  rpe: number | null;
  fatigue: number | null;
  pain: number | null;
  notes: string | null;
  recovery_note: string | null;
  is_demo: boolean;
  deleted_at: string | null;
  metrics: Metric[];
  muscles: MuscleLink[];
}

/** Séance telle que renvoyée par le serveur. */
export interface ServerSession extends SessionData {
  user_id: string;
  version: number;
  server_seq: number;
  created_at: string;
  updated_at: string;
}

export type SyncState = 'pending' | 'synced' | 'conflict';

/** Enregistrement local (IndexedDB). */
export interface LocalSession {
  id: string;
  user_id: string;
  started_at: string; // copie pour l'index de tri
  data: SessionData;
  base: ServerSession | null; // dernière version serveur connue
  sync_state: SyncState;
  op_id: string | null; // identifiant de l'opération en attente (idempotence)
  local_updated_at: string;
  conflict?: { remote: ServerSession; fields: string[] } | null;
  last_error?: string | null;
}

export type PushResult =
  | { status: 'ok'; row: ServerSession; replayed?: boolean }
  | { status: 'conflict'; row: ServerSession };

/** Couche d'accès aux données distantes, indépendante du fournisseur. */
export interface RemoteProvider {
  pushSession(data: SessionData, baseVersion: number, opId: string): Promise<PushResult>;
  pullSessions(since: number, limit: number): Promise<ServerSession[]>;
  fetchRevisions?(sessionId: string): Promise<{ version: number; changed_at: string; snapshot: Partial<ServerSession> }[]>;
}

export class NetworkError extends Error {
  constructor(message = 'Réseau indisponible') {
    super(message);
    this.name = 'NetworkError';
  }
}
