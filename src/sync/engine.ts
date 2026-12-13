import type { LocalSession, RemoteProvider, ServerSession, SessionData } from '../lib/types';
import { NetworkError } from '../lib/types';
import type { SessionStore } from '../db/local';
import { normalize, sameContent, threeWayMerge, type SyncField } from './merge';
import { uuid } from '../lib/util';

export interface SyncReport {
  pushed: number;
  pulled: number;
  conflicts: number;
  errors: string[];
  offline: boolean;
}

/**
 * Moteur de synchronisation :
 *  1. envoie chaque séance en attente (une opération = un identifiant unique, rejouable sans doublon) ;
 *  2. récupère les séances modifiées ailleurs depuis le dernier curseur ;
 *  3. fusionne champ par champ ; en cas de désaccord réel, marque la séance « conflit ».
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null;

  constructor(
    private store: SessionStore,
    private remote: RemoteProvider,
    private userId: string
  ) {}

  private cursorKey() {
    return `cursor:${this.userId}`;
  }

  sync(): Promise<SyncReport> {
    // Une seule synchronisation à la fois
    if (!this.running) {
      this.running = this.doSync().finally(() => (this.running = null));
    }
    return this.running;
  }

  async resetCursor() {
    await this.store.setMeta(this.cursorKey(), 0);
  }

  private async doSync(): Promise<SyncReport> {
    const report: SyncReport = { pushed: 0, pulled: 0, conflicts: 0, errors: [], offline: false };
    try {
      // Envoi, réception, puis renvoi de ce que la fusion a éventuellement produit
      for (let round = 0; round < 3 && (await this.pushAll(report)) > 0; round++);
      await this.pullAll(report);
      for (let round = 0; round < 3 && (await this.pushAll(report)) > 0; round++);
      await this.store.setMeta(`lastSync:${this.userId}`, new Date().toISOString());
    } catch (e) {
      if (e instanceof NetworkError) report.offline = true;
      else report.errors.push(e instanceof Error ? e.message : String(e));
    }
    return report;
  }

  /** Renvoie le nombre de séances envoyées avec succès. */
  private async pushAll(report: SyncReport): Promise<number> {
    let ok = 0;
    const pending = await this.store.db.sessions
      .where('user_id')
      .equals(this.userId)
      .filter((r) => r.sync_state === 'pending')
      .toArray();
    for (const rec of pending) {
      try {
        await this.pushOne(rec, report);
        ok++;
      } catch (e) {
        if (e instanceof NetworkError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        report.errors.push(msg);
        await this.store.db.sessions.update(rec.id, { last_error: msg });
      }
    }
    return ok;
  }

  private async pushOne(rec: LocalSession, report: SyncReport) {
    const opId = rec.op_id ?? uuid();
    const sent = normalize(rec.data);
    const res = await this.remote.pushSession(sent, rec.base?.version ?? 0, opId);
    const row = res.row;
    await this.store.db.transaction('rw', this.store.db.sessions, async () => {
      const current = await this.store.db.sessions.get(rec.id);
      if (!current) return;
      if (res.status === 'ok') {
        report.pushed++;
        const editedMeanwhile = current.op_id !== opId;
        const local = normalize(current.data);
        if (!editedMeanwhile && sameContent(local, normalize(row))) {
          await this.store.db.sessions.put(this.synced(current, row));
        } else {
          // Le contenu local a changé pendant l'envoi (ou rejeu d'une ancienne opération) :
          // on garde le local, avec la nouvelle base serveur, et on renverra.
          await this.store.db.sessions.put({ ...current, base: row, sync_state: 'pending', op_id: editedMeanwhile ? current.op_id : uuid() });
        }
      } else {
        await this.applyRemote(current, row, report);
      }
    });
  }

  private async pullAll(report: SyncReport) {
    let cursor = await this.store.getMeta<number>(this.cursorKey(), 0);
    for (let guard = 0; guard < 100; guard++) {
      const rows = await this.remote.pullSessions(cursor, 200);
      if (rows.length === 0) break;
      await this.store.db.transaction('rw', this.store.db.sessions, async () => {
        for (const row of rows) {
          const current = await this.store.db.sessions.get(row.id);
          if (current && current.user_id !== this.userId) continue;
          await this.applyRemote(current ?? null, row, report);
          report.pulled++;
        }
      });
      cursor = Math.max(cursor, ...rows.map((r) => Number(r.server_seq)));
      await this.store.setMeta(this.cursorKey(), cursor);
      if (rows.length < 200) break;
    }
  }

  /** Intègre une version serveur dans le stockage local. */
  private async applyRemote(current: LocalSession | null, row: ServerSession, report: SyncReport) {
    if (!current) {
      await this.store.db.sessions.put(this.synced(null, row));
      return;
    }
    if (current.base && row.version <= current.base.version) return; // déjà connu
    if (current.conflict && row.version <= current.conflict.remote.version) return; // conflit déjà signalé
    if (current.sync_state === 'synced') {
      await this.store.db.sessions.put(this.synced(current, row));
      return;
    }
    // Modifications locales non envoyées + version serveur plus récente → fusion
    const base = current.base ? normalize(current.base) : null;
    const { merged, conflicts } = threeWayMerge(base, normalize(current.data), normalize(row));
    if (conflicts.length === 0) {
      if (sameContent(merged, normalize(row))) {
        await this.store.db.sessions.put(this.synced(current, row));
      } else {
        await this.store.db.sessions.put({ ...current, data: merged, base: row, sync_state: 'pending', op_id: uuid(), conflict: null });
      }
    } else {
      report.conflicts++;
      await this.store.db.sessions.put({
        ...current,
        data: merged,
        sync_state: 'conflict',
        conflict: { remote: row, fields: conflicts }
      });
    }
  }

  private synced(current: LocalSession | null, row: ServerSession): LocalSession {
    const data = normalize(row);
    return {
      id: row.id,
      user_id: this.userId,
      started_at: data.started_at,
      data,
      base: row,
      sync_state: 'synced',
      op_id: null,
      local_updated_at: current?.local_updated_at ?? new Date().toISOString(),
      conflict: null,
      last_error: null
    };
  }
}

/**
 * Résolution manuelle d'un conflit : pour chaque champ, l'utilisateur choisit « ma version »
 * ou « version de l'autre appareil ». Le résultat repart en attente, basé sur la version serveur.
 */
export async function resolveConflict(
  store: SessionStore,
  id: string,
  choices: Partial<Record<SyncField, 'local' | 'remote'>>
) {
  const rec = await store.get(id);
  if (!rec || rec.sync_state !== 'conflict' || !rec.conflict) return;
  const remote = normalize(rec.conflict.remote);
  const local = normalize(rec.data);
  const result: SessionData = { ...local };
  for (const f of rec.conflict.fields as SyncField[]) {
    (result as any)[f] = choices[f] === 'remote' ? remote[f] : local[f];
  }
  await store.db.sessions.put({
    ...rec,
    data: result,
    base: rec.conflict.remote,
    sync_state: 'pending',
    op_id: uuid(),
    conflict: null
  });
}
