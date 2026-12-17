import type { LocalMedia, LocalSession } from './types';
import { deviceInfo, muscleLabel } from './catalog';

export function exportJSON(rows: LocalSession[], media: LocalMedia[] = []): string {
  return JSON.stringify(
    {
      format: 'mon-coach-ia/v2',
      exported_at: new Date().toISOString(),
      sessions: rows.map((r) => ({ ...r.data, version: r.base?.version ?? null, sync_state: r.sync_state })),
      // Photos et notes vocales : description et texte lu (les fichiers eux-mêmes restent sur le serveur)
      media: media.map(({ data: _d, sync_state, uploaded: _u, last_error: _e, ...m }) => ({ ...m, sync_state }))
    },
    null,
    2
  );
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV séparé par des points-virgules (ouverture directe dans Excel en français). */
export function exportCSV(rows: LocalSession[]): string {
  const head = ['id', 'date', 'appareil', 'programme', 'objectif', 'duree_min', 'difficulte', 'fatigue', 'douleur', 'zones', 'mesures', 'notes', 'demo', 'supprimee'];
  const lines = rows.map((r) => {
    const d = r.data;
    return [
      d.id,
      d.started_at,
      deviceInfo(d.device_type).label,
      d.program_name,
      d.objective,
      d.duration_seconds != null ? Math.round(d.duration_seconds / 60) : '',
      d.rpe,
      d.fatigue,
      d.pain,
      d.muscles.map((m) => muscleLabel(m.muscle_code)).join(', '),
      d.metrics.map((m) => `${m.channel_or_electrode ? m.channel_or_electrode + ' ' : ''}${m.metric_key}=${m.value_numeric ?? m.value_text ?? ''}${m.unit ? ' ' + m.unit : ''}`).join(' | '),
      d.notes,
      d.is_demo ? 'oui' : 'non',
      d.deleted_at ? 'oui' : 'non'
    ]
      .map(csvCell)
      .join(';');
  });
  return '﻿' + [head.join(';'), ...lines].join('\r\n');
}

export function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
