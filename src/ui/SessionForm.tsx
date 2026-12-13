import { useMemo, useState } from 'react';
import type { DeviceType, Metric, SessionData } from '../lib/types';
import { DEVICES, METRIC_TEMPLATES, MUSCLES, OBJECTIVES, PROGRAM_SUGGESTIONS, deviceInfo } from '../lib/catalog';
import { fromLocalInput, toLocalInput, uuid } from '../lib/util';
import { EMS_INTENSITY_NOTE, fatigueWarning, painWarning } from '../lib/safety';
import { Notice, Scale } from './common';

interface Props {
  initial?: SessionData;
  onSave: (data: SessionData) => Promise<void>;
  onCancel: () => void;
}

interface ChannelRow {
  key: string;
  label: string;
  value: string;
}

function emptySession(): SessionData {
  return {
    id: uuid(),
    device_type: 'compex_sp8',
    started_at: new Date().toISOString(),
    duration_seconds: null,
    program_name: null,
    objective: null,
    rpe: null,
    fatigue: null,
    pain: null,
    notes: null,
    recovery_note: null,
    is_demo: false,
    deleted_at: null,
    metrics: [],
    muscles: []
  };
}

const defaultChannels = (t: DeviceType): ChannelRow[] =>
  t === 'compex_sp8'
    ? [1, 2, 3, 4].map((n) => ({ key: uuid(), label: `Canal ${n}`, value: '' }))
    : t === 'emotion_ihome'
      ? [{ key: uuid(), label: '', value: '' }]
      : [];

export function SessionForm({ initial, onSave, onCancel }: Props) {
  const start = useMemo(() => initial ?? emptySession(), [initial]);
  const [d, setD] = useState<SessionData>(start);
  const [when, setWhen] = useState(toLocalInput(start.started_at));
  const [minutes, setMinutes] = useState(start.duration_seconds != null ? String(Math.round(start.duration_seconds / 60)) : '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isEms = deviceInfo(d.device_type).ems;

  // Intensités EMS par canal / zone
  const [channels, setChannels] = useState<ChannelRow[]>(() => {
    const existing = start.metrics.filter((m) => m.metric_key === 'intensite');
    if (existing.length) return existing.map((m) => ({ key: uuid(), label: m.channel_or_electrode ?? '', value: m.value_numeric?.toString() ?? '' }));
    return defaultChannels(start.device_type);
  });
  // Mesures standard (vélo, tapis)
  const [fields, setFields] = useState<Record<string, string>>(() =>
    Object.fromEntries(start.metrics.filter((m) => m.metric_key !== 'intensite' && !m.metric_key.startsWith('perso:')).map((m) => [m.metric_key, m.value_numeric?.toString() ?? '']))
  );
  // Mesures personnalisées
  const [custom, setCustom] = useState<{ key: string; name: string; value: string; unit: string }[]>(() =>
    start.metrics
      .filter((m) => m.metric_key.startsWith('perso:'))
      .map((m) => ({ key: uuid(), name: m.metric_key.slice(6), value: m.value_numeric?.toString() ?? m.value_text ?? '', unit: m.unit ?? '' }))
  );

  const set = <K extends keyof SessionData>(k: K, v: SessionData[K]) => setD((x) => ({ ...x, [k]: v }));

  const changeDevice = (t: DeviceType) => {
    setD((x) => ({ ...x, device_type: t }));
    if (!channels.some((c) => c.value)) setChannels(defaultChannels(t));
  };

  const toggleMuscle = (code: string) =>
    setD((x) => ({
      ...x,
      muscles: x.muscles.some((m) => m.muscle_code === code)
        ? x.muscles.filter((m) => m.muscle_code !== code)
        : [...x.muscles, { muscle_code: code, relation: 'direct', confidence: null }]
    }));

  const parseNum = (s: string): number | null => {
    const v = s.trim().replace(',', '.');
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!when) return setError('Indiquez la date et l’heure.');
    const mins = parseNum(minutes);
    if (Number.isNaN(mins) || (mins != null && (mins < 0 || mins > 1440))) return setError('Durée invalide (en minutes, entre 0 et 1440).');

    const metrics: Metric[] = [];
    if (isEms) {
      for (const c of channels) {
        const v = parseNum(c.value);
        if (v == null) continue;
        if (Number.isNaN(v) || v < 0 || v > 999) return setError(`Intensité invalide pour « ${c.label || 'zone'} ».`);
        metrics.push({ metric_key: 'intensite', value_numeric: v, value_text: null, unit: 'niveau', channel_or_electrode: c.label.trim() || null, source: 'manual', confirmed: true });
      }
    }
    for (const t of METRIC_TEMPLATES[d.device_type]) {
      const v = parseNum(fields[t.key] ?? '');
      if (v == null) continue;
      if (Number.isNaN(v) || (t.min != null && v < t.min) || (t.max != null && v > t.max)) return setError(`${t.label} : valeur hors limites.`);
      metrics.push({ metric_key: t.key, value_numeric: v, value_text: null, unit: t.unit, channel_or_electrode: null, source: 'manual', confirmed: true });
    }
    for (const c of custom) {
      if (!c.name.trim() || !c.value.trim()) continue;
      const v = parseNum(c.value);
      metrics.push({
        metric_key: 'perso:' + c.name.trim().slice(0, 50),
        value_numeric: v != null && !Number.isNaN(v) ? v : null,
        value_text: v == null || Number.isNaN(v) ? c.value.trim().slice(0, 500) : null,
        unit: c.unit.trim() || null,
        channel_or_electrode: null,
        source: 'manual',
        confirmed: true
      });
    }

    const data: SessionData = {
      ...d,
      started_at: fromLocalInput(when),
      duration_seconds: mins == null ? null : Math.round(mins * 60),
      program_name: d.program_name?.trim() || null,
      objective: d.objective?.trim() || null,
      notes: d.notes?.trim() || null,
      metrics
    };
    setSaving(true);
    try {
      await onSave(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setSaving(false);
    }
  }

  const pw = painWarning(d.pain);
  const fw = fatigueWarning(d.fatigue);

  return (
    <form className="form" onSubmit={submit}>
      <fieldset>
        <legend>Appareil</legend>
        <div className="device-grid">
          {DEVICES.map((dev) => (
            <button
              type="button"
              key={dev.type}
              className={`device-btn ${d.device_type === dev.type ? 'on' : ''}`}
              aria-pressed={d.device_type === dev.type}
              onClick={() => changeDevice(dev.type)}
            >
              <span className="dev-icon" aria-hidden>{dev.icon}</span>
              {dev.label}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="row2">
        <label>
          Date et heure
          <input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} required />
        </label>
        <label>
          Durée (minutes)
          <input inputMode="decimal" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="ex. 25" />
        </label>
      </div>

      <label>
        Programme
        <input
          list="programs"
          value={d.program_name ?? ''}
          onChange={(e) => set('program_name', e.target.value)}
          placeholder="ex. Endurance"
          maxLength={200}
        />
        <datalist id="programs">
          {PROGRAM_SUGGESTIONS[d.device_type].map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </label>

      <label>
        Objectif
        <input list="objectives" value={d.objective ?? ''} onChange={(e) => set('objective', e.target.value)} maxLength={200} />
        <datalist id="objectives">
          {OBJECTIVES.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </label>

      {isEms && (
        <fieldset>
          <legend>{d.device_type === 'compex_sp8' ? 'Intensités par canal' : 'Intensités par zone / électrode'}</legend>
          <p className="muted small">{EMS_INTENSITY_NOTE}</p>
          {channels.map((c, i) => (
            <div className="row-channel" key={c.key}>
              <input
                aria-label="Canal ou zone"
                value={c.label}
                placeholder={d.device_type === 'compex_sp8' ? 'Canal' : 'Zone (ex. abdominaux)'}
                onChange={(e) => setChannels((cs) => cs.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
                maxLength={40}
              />
              <input
                aria-label="Intensité"
                inputMode="numeric"
                value={c.value}
                placeholder="intensité"
                onChange={(e) => setChannels((cs) => cs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
              />
              <button type="button" className="icon-btn" aria-label="Retirer" onClick={() => setChannels((cs) => cs.filter((_, j) => j !== i))}>
                ×
              </button>
            </div>
          ))}
          <button type="button" className="btn ghost small" onClick={() => setChannels((cs) => [...cs, { key: uuid(), label: '', value: '' }])}>
            + Ajouter {d.device_type === 'compex_sp8' ? 'un canal' : 'une zone'}
          </button>
        </fieldset>
      )}

      {METRIC_TEMPLATES[d.device_type].length > 0 && (
        <fieldset>
          <legend>Mesures</legend>
          <div className="metric-grid">
            {METRIC_TEMPLATES[d.device_type].map((t) => (
              <label key={t.key}>
                {t.label} <span className="muted">({t.unit})</span>
                <input inputMode="decimal" value={fields[t.key] ?? ''} onChange={(e) => setFields((f) => ({ ...f, [t.key]: e.target.value }))} />
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <fieldset>
        <legend>Autres mesures (facultatif)</legend>
        {custom.map((c, i) => (
          <div className="row-custom" key={c.key}>
            <input placeholder="Nom" value={c.name} maxLength={50} onChange={(e) => setCustom((cs) => cs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input placeholder="Valeur" value={c.value} onChange={(e) => setCustom((cs) => cs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
            <input placeholder="Unité" value={c.unit} maxLength={20} onChange={(e) => setCustom((cs) => cs.map((x, j) => (j === i ? { ...x, unit: e.target.value } : x)))} />
            <button type="button" className="icon-btn" aria-label="Retirer" onClick={() => setCustom((cs) => cs.filter((_, j) => j !== i))}>
              ×
            </button>
          </div>
        ))}
        <button type="button" className="btn ghost small" onClick={() => setCustom((cs) => [...cs, { key: uuid(), name: '', value: '', unit: '' }])}>
          + Ajouter une mesure
        </button>
      </fieldset>

      <fieldset>
        <legend>Zones musculaires travaillées</legend>
        <p className="muted small">Indiquez les zones où vous avez placé les électrodes ou que vous avez sollicitées.</p>
        <div className="chips">
          {MUSCLES.map((m) => {
            const on = d.muscles.some((x) => x.muscle_code === m.code);
            return (
              <button type="button" key={m.code} className={`chip ${on ? 'on' : ''}`} aria-pressed={on} onClick={() => toggleMuscle(m.code)}>
                {m.label}
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset>
        <legend>Ressenti</legend>
        <Scale label="Difficulté perçue" value={d.rpe} min={1} max={10} onChange={(v) => set('rpe', v)} hint={['très facile', 'maximale']} />
        <Scale label="Douleur" value={d.pain} min={0} max={10} onChange={(v) => set('pain', v)} hint={['aucune', 'insupportable']} />
        {pw && <Notice kind={d.pain! >= 7 ? 'danger' : 'warn'}>{pw}</Notice>}
        <Scale label="Fatigue" value={d.fatigue} min={1} max={10} onChange={(v) => set('fatigue', v)} hint={['en forme', 'épuisé']} />
        {fw && <Notice kind="warn">{fw}</Notice>}
        <label>
          Commentaire
          <textarea rows={3} value={d.notes ?? ''} onChange={(e) => set('notes', e.target.value)} maxLength={5000} placeholder="Sensations, remarques…" />
        </label>
      </fieldset>

      <Notice>Photos de l’écran et notes vocales arriveront en phase 2.</Notice>

      {error && <Notice kind="danger">{error}</Notice>}
      <div className="form-actions">
        <button type="button" className="btn ghost" onClick={onCancel}>
          Annuler
        </button>
        <button type="submit" className="btn primary" disabled={saving}>
          {saving ? 'Enregistrement…' : 'Enregistrer'}
        </button>
      </div>
    </form>
  );
}
