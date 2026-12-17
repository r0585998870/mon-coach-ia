import type { LocalDB } from '../db/local';
import type { LocalMedia, MediaRemote, MediaRow } from '../lib/types';
import { NetworkError, SchemaMissingError } from '../lib/types';

export interface MediaReport {
  uploaded: number;
  deleted: number;
  pulled: number;
  waiting: number; // médias dont la séance n'est pas encore sur le serveur
  errors: string[];
  offline: boolean;
  schemaMissing: boolean;
}

const toRow = (m: LocalMedia): MediaRow => ({
  id: m.id,
  session_id: m.session_id,
  user_id: m.user_id,
  type: m.type,
  storage_path: m.storage_path,
  mime_type: m.mime_type,
  size_bytes: m.size_bytes,
  duration_seconds: m.duration_seconds,
  transcription: m.transcription,
  ocr_text: m.ocr_text,
  created_at: m.created_at,
  deleted_at: m.deleted_at
});

/**
 * Synchronisation des photos et notes vocales.
 * Un média ne change pas après sa création : seules l'ajout et la suppression circulent.
 * Chaque étape peut être rejouée sans doublon (même identifiant, même emplacement de fichier).
 */
export class MediaSync {
  private running: Promise<MediaReport> | null = null;

  constructor(
    private db: LocalDB,
    private remote: MediaRemote,
    private userId: string
  ) {}

  private cursorKey() {
    return `mediaCursor:${this.userId}`;
  }

  async resetCursor() {
    await this.db.meta.put({ key: this.cursorKey(), value: 0 });
  }

  sync(): Promise<MediaReport> {
    if (!this.running) this.running = this.doSync().finally(() => (this.running = null));
    return this.running;
  }

  private async doSync(): Promise<MediaReport> {
    const report: MediaReport = { uploaded: 0, deleted: 0, pulled: 0, waiting: 0, errors: [], offline: false, schemaMissing: false };
    try {
      await this.pushAll(report);
      await this.pullAll(report);
    } catch (e) {
      if (e instanceof NetworkError) report.offline = true;
      else if (e instanceof SchemaMissingError) report.schemaMissing = true;
      else report.errors.push(e instanceof Error ? e.message : String(e));
    }
    return report;
  }

  private async pushAll(report: MediaReport) {
    const pending = await this.db.media
      .where('user_id')
      .equals(this.userId)
      .filter((m) => m.sync_state === 'pending')
      .toArray();
    for (const m of pending) {
      // La séance doit d'abord exister sur le serveur (lien obligatoire)
      const session = await this.db.sessions.get(m.session_id);
      if (!session?.base) {
        report.waiting++;
        continue;
      }
      try {
        await this.pushOne(m, report);
      } catch (e) {
        if (e instanceof NetworkError || e instanceof SchemaMissingError) throw e;
        const msg = e instanceof Error ? e.message : String(e);
        report.errors.push(msg);
        await this.db.media.update(m.id, { last_error: msg });
      }
    }
  }

  private async pushOne(m: LocalMedia, report: MediaReport) {
    if (m.deleted_at) {
      await this.remote.removeFile(m.storage_path);
      const row = await this.remote.upsertMedia(toRow(m));
      await this.db.media.put({ ...m, data: null, sync_state: 'synced', uploaded: false, server_seq: row.server_seq, last_error: null });
      report.deleted++;
      return;
    }
    if (!m.uploaded) {
      if (!m.data) throw new Error('Fichier absent de cet appareil');
      await this.remote.uploadFile(m.storage_path, m.data, m.mime_type);
      await this.db.media.update(m.id, { uploaded: true });
    }
    const row = await this.remote.upsertMedia(toRow(m));
    // Supprimé localement pendant l'envoi ? On le laisse en attente pour propager la suppression.
    const current = await this.db.media.get(m.id);
    if (current && !current.deleted_at) {
      await this.db.media.put({ ...current, uploaded: true, sync_state: 'synced', server_seq: row.server_seq, last_error: null });
    }
    report.uploaded++;
  }

  private async pullAll(report: MediaReport) {
    let cursor = await this.db.meta.get(this.cursorKey()).then((r) => (r?.value as number) ?? 0);
    for (let guard = 0; guard < 100; guard++) {
      const rows = await this.remote.pullMedia(cursor, 200);
      if (rows.length === 0) break;
      await this.db.transaction('rw', this.db.media, async () => {
        for (const row of rows) {
          if (row.user_id !== this.userId) continue;
          const local = await this.db.media.get(row.id);
          if (local?.sync_state === 'pending' && !row.deleted_at) continue; // changement local à envoyer
          await this.db.media.put({
            ...row,
            data: row.deleted_at ? null : (local?.data ?? null),
            sync_state: 'synced',
            uploaded: !row.deleted_at,
            last_error: null
          });
          report.pulled++;
        }
      });
      cursor = Math.max(cursor, ...rows.map((r) => Number(r.server_seq ?? 0)));
      await this.db.meta.put({ key: this.cursorKey(), value: cursor });
      if (rows.length < 200) break;
    }
  }

  /** Télécharge le fichier d'un média venu d'un autre appareil (à l'affichage). */
  async ensureData(id: string): Promise<ArrayBuffer | null> {
    const m = await this.db.media.get(id);
    if (!m || m.deleted_at) return null;
    if (m.data) return m.data;
    if (!m.uploaded) return null;
    const data = await this.remote.downloadFile(m.storage_path);
    const current = await this.db.media.get(id);
    if (current && !current.deleted_at) await this.db.media.update(id, { data });
    return data;
  }
}
