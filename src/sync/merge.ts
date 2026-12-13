import type { Metric, MuscleLink, ServerSession, SessionData } from '../lib/types';

/** Champs synchronisés et comparés un par un. */
export const SYNC_FIELDS = [
  'device_type',
  'started_at',
  'duration_seconds',
  'program_name',
  'objective',
  'rpe',
  'fatigue',
  'pain',
  'notes',
  'recovery_note',
  'is_demo',
  'deleted_at',
  'metrics',
  'muscles'
] as const satisfies readonly (keyof SessionData)[];

export type SyncField = (typeof SYNC_FIELDS)[number];

export const FIELD_LABELS: Record<SyncField, string> = {
  device_type: 'Appareil',
  started_at: 'Date et heure',
  duration_seconds: 'Durée',
  program_name: 'Programme',
  objective: 'Objectif',
  rpe: 'Difficulté perçue',
  fatigue: 'Fatigue',
  pain: 'Douleur',
  notes: 'Notes',
  recovery_note: 'Récupération',
  is_demo: 'Donnée de démonstration',
  deleted_at: 'Suppression',
  metrics: 'Mesures',
  muscles: 'Zones musculaires'
};

const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v));
const str = (v: unknown): string | null => (v === null || v === undefined || v === '' ? null : String(v));
const iso = (v: unknown): string | null => (v ? new Date(String(v)).toISOString() : null);

function normMetric(m: Partial<Metric>): Metric {
  return {
    metric_key: String(m.metric_key ?? ''),
    value_numeric: num(m.value_numeric),
    value_text: str(m.value_text),
    unit: str(m.unit),
    channel_or_electrode: str(m.channel_or_electrode),
    source: (m.source ?? 'manual') as Metric['source'],
    confirmed: m.confirmed ?? true
  };
}

function normMuscle(m: Partial<MuscleLink>): MuscleLink {
  return { muscle_code: String(m.muscle_code), relation: m.relation ?? 'direct', confidence: num(m.confidence) };
}

/** Met une séance (locale ou serveur) sous une forme canonique comparable. */
export function normalize(s: Partial<SessionData> & { id: string }): SessionData {
  const metrics = (s.metrics ?? []).map(normMetric).sort((a, b) =>
    `${a.metric_key}|${a.channel_or_electrode ?? ''}`.localeCompare(`${b.metric_key}|${b.channel_or_electrode ?? ''}`)
  );
  const seen = new Set<string>();
  const muscles = (s.muscles ?? [])
    .map(normMuscle)
    .filter((m) => (seen.has(m.muscle_code) ? false : (seen.add(m.muscle_code), true)))
    .sort((a, b) => a.muscle_code.localeCompare(b.muscle_code));
  return {
    id: s.id,
    device_type: (s.device_type ?? 'autre') as SessionData['device_type'],
    started_at: iso(s.started_at) ?? new Date(0).toISOString(),
    duration_seconds: num(s.duration_seconds),
    program_name: str(s.program_name),
    objective: str(s.objective),
    rpe: num(s.rpe),
    fatigue: num(s.fatigue),
    pain: num(s.pain),
    notes: str(s.notes),
    recovery_note: str(s.recovery_note),
    is_demo: Boolean(s.is_demo),
    deleted_at: iso(s.deleted_at),
    metrics,
    muscles
  };
}

export function sameField(a: SessionData, b: SessionData, f: SyncField): boolean {
  return JSON.stringify(a[f]) === JSON.stringify(b[f]);
}

export function sameContent(a: SessionData, b: SessionData): boolean {
  return SYNC_FIELDS.every((f) => sameField(a, b, f));
}

/**
 * Fusion à trois voies, champ par champ.
 * - champ modifié d'un seul côté : on garde la modification ;
 * - modifié des deux côtés avec la même valeur : pas de conflit ;
 * - modifié des deux côtés différemment : conflit (jamais d'écrasement silencieux).
 */
export function threeWayMerge(
  base: SessionData | null,
  local: SessionData,
  remote: SessionData
): { merged: SessionData; conflicts: SyncField[] } {
  const merged = { ...remote } as SessionData;
  const conflicts: SyncField[] = [];
  for (const f of SYNC_FIELDS) {
    const localChanged = base ? !sameField(base, local, f) : true;
    const remoteChanged = base ? !sameField(base, remote, f) : true;
    if (sameField(local, remote, f)) {
      (merged as any)[f] = remote[f];
    } else if (localChanged && !remoteChanged) {
      (merged as any)[f] = local[f];
    } else if (!localChanged && remoteChanged) {
      (merged as any)[f] = remote[f];
    } else {
      conflicts.push(f);
      (merged as any)[f] = local[f];
    }
  }
  return { merged, conflicts };
}

export function stripServer(s: ServerSession): SessionData {
  return normalize(s);
}
