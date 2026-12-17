import type { LocalDB } from './local';
import type { LocalMedia, MediaKind } from '../lib/types';
import { baseMime, mediaPath } from '../lib/media';
import { uuid } from '../lib/util';

export interface NewMedia {
  id?: string;
  type: MediaKind;
  mime_type: string;
  data: ArrayBuffer;
  duration_seconds?: number | null;
  ocr_text?: string | null;
  transcription?: string | null;
}

/** Photos et notes vocales enregistrées sur l'appareil. Toutes les opérations passent par ici. */
export class MediaStore {
  constructor(public db: LocalDB) {}

  async forSession(userId: string, sessionId: string): Promise<LocalMedia[]> {
    const rows = await this.db.media.where('session_id').equals(sessionId).toArray();
    return rows
      .filter((m) => m.user_id === userId && !m.deleted_at)
      .sort((a, b) => a.created_at.localeCompare(b.created_at));
  }

  get(id: string) {
    return this.db.media.get(id);
  }

  async add(userId: string, sessionId: string, m: NewMedia): Promise<LocalMedia> {
    const id = m.id ?? uuid();
    const mime = baseMime(m.mime_type);
    const rec: LocalMedia = {
      id,
      session_id: sessionId,
      user_id: userId,
      type: m.type,
      storage_path: mediaPath(userId, sessionId, id, mime),
      mime_type: mime,
      size_bytes: m.data.byteLength,
      duration_seconds: m.duration_seconds ?? null,
      transcription: m.transcription ?? null,
      ocr_text: m.ocr_text ? m.ocr_text.slice(0, 10000) : null,
      created_at: new Date().toISOString(),
      deleted_at: null,
      data: m.data,
      sync_state: 'pending',
      uploaded: false,
      last_error: null
    };
    if (rec.size_bytes < 1) throw new Error('Fichier vide');
    if (rec.size_bytes > 10 * 1024 * 1024) throw new Error('Fichier trop lourd (10 Mo maximum)');
    await this.db.media.put(rec);
    return rec;
  }

  /** Suppression : synchronisée sur les autres appareils, le fichier est retiré du serveur. */
  async remove(userId: string, id: string) {
    const m = await this.get(id);
    if (!m || m.user_id !== userId) return;
    await this.db.media.put({ ...m, deleted_at: new Date().toISOString(), data: null, sync_state: 'pending' });
  }

  pendingCount(userId: string) {
    return this.db.media.where('user_id').equals(userId).filter((m) => m.sync_state === 'pending').count();
  }

  /** Espace occupé sur cet appareil par les fichiers. */
  async localUsage(userId: string) {
    const rows = await this.db.media.where('user_id').equals(userId).toArray();
    const live = rows.filter((m) => !m.deleted_at);
    return {
      count: live.length,
      photos: live.filter((m) => m.type === 'photo').length,
      audios: live.filter((m) => m.type === 'audio').length,
      bytesOnDevice: live.reduce((a, m) => a + (m.data?.byteLength ?? 0), 0)
    };
  }

  /** Libère l'espace : retire de l'appareil les fichiers déjà sauvegardés sur le serveur (re-téléchargés à la demande). */
  async freeSynced(userId: string) {
    const rows = await this.db.media
      .where('user_id')
      .equals(userId)
      .filter((m) => m.sync_state === 'synced' && m.uploaded && m.data != null)
      .toArray();
    for (const m of rows) await this.db.media.update(m.id, { data: null });
    return rows.length;
  }
}
