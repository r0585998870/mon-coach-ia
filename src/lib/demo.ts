import type { SessionData } from './types';
import { uuid } from './util';

/**
 * Données de DÉMONSTRATION, clairement marquées (is_demo = true, badge « Démo »).
 * Elles ne représentent aucune séance réelle et peuvent être supprimées d'un clic.
 */
export function buildDemoSessions(now = new Date()): SessionData[] {
  const at = (daysBack: number, hour: number) => {
    const d = new Date(now);
    d.setDate(d.getDate() - daysBack);
    d.setHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  const base = { objective: 'Reprise progressive', recovery_note: null, is_demo: true, deleted_at: null, notes: 'Exemple de démonstration' };
  const ems = (ch: string, v: number) => ({
    metric_key: 'intensite', value_numeric: v, value_text: null, unit: 'niveau', channel_or_electrode: ch, source: 'manual' as const, confirmed: true
  });
  const m = (key: string, v: number, unit: string) => ({
    metric_key: key, value_numeric: v, value_text: null, unit, channel_or_electrode: null, source: 'manual' as const, confirmed: true
  });
  const dm = (code: string) => ({ muscle_code: code, relation: 'direct' as const, confidence: null });
  return [
    { ...base, id: uuid(), device_type: 'compex_sp8', started_at: at(1, 9), duration_seconds: 1500, program_name: 'Endurance', rpe: 5, fatigue: 4, pain: 0,
      metrics: [ems('Canal 1', 32), ems('Canal 2', 34)], muscles: [dm('quadriceps')] },
    { ...base, id: uuid(), device_type: 'velo', started_at: at(2, 18), duration_seconds: 1800, program_name: 'Endurance', rpe: 4, fatigue: 3, pain: 0,
      metrics: [m('distance', 9.5, 'km'), m('vitesse_moy', 19, 'km/h'), m('resistance', 6, 'niveau')], muscles: [dm('quadriceps'), dm('mollets')] },
    { ...base, id: uuid(), device_type: 'emotion_ihome', started_at: at(3, 10), duration_seconds: 1200, program_name: 'Renforcement', rpe: 6, fatigue: 5, pain: 1,
      metrics: [ems('Abdominaux', 40), ems('Fessiers', 45)], muscles: [dm('abdominaux'), dm('fessiers')] },
    { ...base, id: uuid(), device_type: 'tapis', started_at: at(5, 8), duration_seconds: 2400, program_name: 'Marche inclinée', rpe: 4, fatigue: 3, pain: 0,
      metrics: [m('distance', 3.2, 'km'), m('vitesse_moy', 5, 'km/h'), m('inclinaison', 4, '%')], muscles: [dm('mollets'), dm('fessiers')] }
  ];
}
