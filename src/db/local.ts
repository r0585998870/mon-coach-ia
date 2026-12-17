import Dexie, { type Table } from 'dexie';
import type { LocalMedia, LocalSession, SessionData } from '../lib/types';
import { uuid } from '../lib/util';
import { mediaPath } from '../lib/media';

export interface MetaRow {
  key: string;
  value: unknown;
}

export class LocalDB extends Dexie {
  sessions!: Table<LocalSession, string>;
  meta!: Table<MetaRow, string>;
  media!: Table<LocalMedia, string>;

  constructor(name = 'mon-coach-ia') {
    super(name);
    this.version(1).stores({
      sessions: 'id, user_id, [user_id+started_at], sync_state',
      meta: 'key'
    });
    // Phase 2 : photos et notes vocales (fichiers gardés sur l'appareil, envoyés ensuite)
    this.version(2).stores({
      media: 'id, user_id, session_id, sync_state'
    });
  }
}

/** Opérations locales sur les séances : toutes passent par ici. */
export class SessionStore {
  constructor(public db: LocalDB) {}

  async list(userId: string, opts: { includeDeleted?: boolean } = {}): Promise<LocalSession[]> {
    const rows = await this.db.sessions
      .where('[user_id+started_at]')
      .between([userId, Dexie.minKey], [userId, Dexie.maxKey])
      .reverse()
      .toArray();
    return opts.includeDeleted ? rows : rows.filter((r) => !r.data.deleted_at);
  }

  get(id: string) {
    return this.db.sessions.get(id);
  }

  /** Création ou modification locale : la séance passe « en attente de synchronisation ». */
  async save(userId: string, data: SessionData): Promise<LocalSession> {
    return this.db.transaction('rw', this.db.sessions, async () => {
      const existing = await this.db.sessions.get(data.id);
      if (existing && existing.user_id !== userId) throw new Error('Séance appartenant à un autre compte');
      const rec: LocalSession = {
        id: data.id,
        user_id: userId,
        started_at: data.started_at,
        data,
        base: existing?.base ?? null,
        sync_state: existing?.sync_state === 'conflict' ? 'conflict' : 'pending',
        op_id: uuid(),
        local_updated_at: new Date().toISOString(),
        conflict: existing?.conflict ?? null,
        last_error: null
      };
      await this.db.sessions.put(rec);
      return rec;
    });
  }

  /** Suppression logique (synchronisée), réversible côté serveur via l'historique. */
  async remove(userId: string, id: string) {
    const rec = await this.get(id);
    if (!rec || rec.user_id !== userId) return;
    await this.save(userId, { ...rec.data, deleted_at: new Date().toISOString() });
  }

  async pendingCount(userId: string) {
    return this.db.sessions.where('user_id').equals(userId).filter((r) => r.sync_state !== 'synced').count();
  }

  async getMeta<T>(key: string, fallback: T): Promise<T> {
    const r = await this.db.meta.get(key);
    return (r?.value as T) ?? fallback;
  }

  setMeta(key: string, value: unknown) {
    return this.db.meta.put({ key, value });
  }

  /** Rattache les séances du mode local (sans compte) à un compte. */
  async adoptLocalSessions(fromUser: string, toUser: string) {
    const rows = await this.db.sessions.where('user_id').equals(fromUser).toArray();
    const media = await this.db.media.where('user_id').equals(fromUser).toArray();
    await this.db.transaction('rw', this.db.sessions, this.db.media, async () => {
      for (const r of rows) {
        await this.db.sessions.put({ ...r, user_id: toUser, base: null, sync_state: 'pending', op_id: uuid(), conflict: null });
      }
      for (const m of media) {
        await this.db.media.put({ ...m, user_id: toUser, storage_path: mediaPath(toUser, m.session_id, m.id, m.mime_type), sync_state: 'pending', uploaded: false });
      }
    });
    return rows.length;
  }
}
