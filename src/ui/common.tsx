import type { ReactNode } from 'react';
import type { LocalSession } from '../lib/types';
import { LOCAL_USER } from '../app/context';
import { deviceInfo, muscleLabel } from '../lib/catalog';
import { fmtDateTime, fmtDuration } from '../lib/util';

export function SyncBadge({ s }: { s: LocalSession }) {
  if (s.user_id === LOCAL_USER) return null;
  if (s.sync_state === 'conflict') return <span className="badge danger">Conflit à résoudre</span>;
  if (s.sync_state === 'pending') return <span className="badge warn" title={s.last_error ?? undefined}>En attente de synchro</span>;
  return null;
}

export function SessionCard({ s, onClick }: { s: LocalSession; onClick: () => void }) {
  const d = s.data;
  const dev = deviceInfo(d.device_type);
  return (
    <button className="card session-card" onClick={onClick}>
      <div className="sc-icon" aria-hidden>{dev.icon}</div>
      <div className="sc-body">
        <div className="sc-title">
          {d.program_name || dev.short}
          {d.is_demo && <span className="badge demo">Démo</span>}
        </div>
        <div className="sc-meta">
          {fmtDateTime(d.started_at)} · {dev.short} · {fmtDuration(d.duration_seconds)}
          {d.rpe != null && <> · effort {d.rpe}/10</>}
        </div>
        {d.muscles.length > 0 && <div className="sc-muscles">{d.muscles.map((m) => muscleLabel(m.muscle_code)).join(', ')}</div>}
        <SyncBadge s={s} />
      </div>
    </button>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

export function Notice({ kind = 'info', children }: { kind?: 'info' | 'warn' | 'danger' | 'ok'; children: ReactNode }) {
  return <div className={`notice ${kind}`} role={kind === 'danger' ? 'alert' : undefined}>{children}</div>;
}

export function Scale({
  label,
  value,
  min,
  max,
  onChange,
  hint
}: {
  label: string;
  value: number | null;
  min: number;
  max: number;
  onChange: (v: number | null) => void;
  hint?: [string, string];
}) {
  const values = Array.from({ length: max - min + 1 }, (_, i) => min + i);
  return (
    <fieldset className="scale">
      <legend>
        {label} {value != null ? <strong>{value}</strong> : <span className="muted">non renseigné</span>}
      </legend>
      <div className="scale-row">
        {values.map((v) => (
          <button
            type="button"
            key={v}
            className={`scale-btn ${value === v ? 'on' : ''}`}
            aria-pressed={value === v}
            onClick={() => onChange(value === v ? null : v)}
          >
            {v}
          </button>
        ))}
      </div>
      {hint && (
        <div className="scale-hint">
          <span>{hint[0]}</span>
          <span>{hint[1]}</span>
        </div>
      )}
    </fieldset>
  );
}
