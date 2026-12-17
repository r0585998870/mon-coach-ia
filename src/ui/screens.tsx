import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp, useRoute } from '../app/context';
import type { LocalSession, SessionData } from '../lib/types';
import { DEVICES, METRIC_LABELS, MUSCLES, deviceInfo, muscleLabel } from '../lib/catalog';
import { fmtNum, daysAgo, fmtDate, fmtDateTime, fmtDuration, relativeDay } from '../lib/util';
import { EMS_INTENSITY_NOTE, fatigueWarning, painWarning } from '../lib/safety';
import { FIELD_LABELS, normalize, type SyncField } from '../sync/merge';
import { resolveConflict } from '../sync/engine';
import { Notice, Section, SessionCard, SyncBadge } from './common';
import { SessionForm } from './SessionForm';
import { DictateButton, SessionMediaSection } from './media';

function useSessions() {
  const { store, userId } = useApp();
  return useLiveQuery(() => (userId ? store.list(userId) : Promise.resolve([] as LocalSession[])), [userId], undefined);
}

/* ------------------------------------------------------------------ Accueil */
export function HomeScreen() {
  const sessions = useSessions();
  const [, go] = useRoute();
  if (!sessions) return <div className="loading">Chargement…</div>;

  const week = sessions.filter((s) => daysAgo(s.data.started_at) < 7);
  const weekMinutes = Math.round(week.reduce((a, s) => a + (s.data.duration_seconds ?? 0), 0) / 60);
  const rpes = week.map((s) => s.data.rpe).filter((x): x is number => x != null);
  const avgRpe = rpes.length ? (rpes.reduce((a, b) => a + b, 0) / rpes.length).toFixed(1) : '—';
  const last = sessions[0];

  // Dernière sollicitation de chaque zone (14 derniers jours)
  const recentMuscles = new Map<string, string>();
  for (const s of sessions) {
    if (daysAgo(s.data.started_at) > 14) continue;
    for (const m of s.data.muscles) if (!recentMuscles.has(m.muscle_code)) recentMuscles.set(m.muscle_code, s.data.started_at);
  }
  const fresh = [...recentMuscles.entries()].filter(([, at]) => daysAgo(at) < 2);
  const alerts = [last && painWarning(last.data.pain), last && daysAgo(last.data.started_at) < 2 && fatigueWarning(last.data.fatigue)].filter(Boolean) as string[];

  return (
    <div className="screen">
      <button className="btn primary big" onClick={() => go('/nouvelle')}>
        + Nouvelle séance
      </button>

      {alerts.map((a) => (
        <Notice key={a} kind="warn">{a}</Notice>
      ))}

      <div className="stats">
        <div className="stat"><span className="stat-v">{week.length}</span><span className="stat-l">séances sur 7 jours</span></div>
        <div className="stat"><span className="stat-v">{weekMinutes}</span><span className="stat-l">minutes sur 7 jours</span></div>
        <div className="stat"><span className="stat-v">{avgRpe}</span><span className="stat-l">effort moyen /10</span></div>
      </div>

      <Section title="Récupération (indicatif)">
        {recentMuscles.size === 0 ? (
          <p className="muted">Aucune zone enregistrée ces 14 derniers jours.</p>
        ) : (
          <>
            <ul className="muscle-list">
              {[...recentMuscles.entries()].map(([code, at]) => (
                <li key={code} className={daysAgo(at) < 2 ? 'recent' : ''}>
                  <span>{muscleLabel(code)}</span>
                  <span className="muted">{relativeDay(at)}</span>
                </li>
              ))}
            </ul>
            {fresh.length > 0 && (
              <p className="small muted">
                Zones travaillées il y a moins de 48 h : en général, on laisse récupérer avant une nouvelle séance intense sur la même zone. Suivez avant tout les consignes de votre kiné.
              </p>
            )}
          </>
        )}
      </Section>

      <Section title="Séances récentes" aside={sessions.length > 0 && <button className="link" onClick={() => go('/historique')}>Tout voir</button>}>
        {sessions.length === 0 ? (
          <div className="empty">
            <p>Aucune séance pour l’instant.</p>
            <p className="muted small">Enregistrez votre première séance, ou chargez des données de démonstration dans Réglages.</p>
          </div>
        ) : (
          sessions.slice(0, 5).map((s) => <SessionCard key={s.id} s={s} onClick={() => go(`/seance/${s.id}`)} />)
        )}
      </Section>

      <Section title="Prochaine séance proposée">
        <p className="muted small">Le planning et les propositions du coach arriveront en phase 3. Aucune séance ne vous sera jamais imposée.</p>
      </Section>
    </div>
  );
}

/* ---------------------------------------------------------- Nouvelle séance */
export function NewSessionScreen() {
  const { store, userId, runSync } = useApp();
  const [, go] = useRoute();
  const [saved, setSaved] = useState<SessionData | null>(null);
  const [recovery, setRecovery] = useState('');

  if (saved) {
    return (
      <div className="screen">
        <Notice kind="ok">Séance enregistrée sur cet appareil. Elle sera synchronisée dès que possible.</Notice>
        <Section title="Comment vous sentez-vous maintenant ?">
          <textarea rows={3} value={recovery} onChange={(e) => setRecovery(e.target.value)} placeholder="ex. jambes lourdes, bonne sensation…" maxLength={2000} />
          <DictateButton onText={(t) => setRecovery((r) => (r.trimEnd() + (r.trim() ? ' ' : '') + t).slice(0, 2000))} />
          <p className="muted small">Pensez à noter demain comment vous avez récupéré (dans le détail de la séance).</p>
          <div className="form-actions">
            <button className="btn ghost" onClick={() => go('/')}>Passer</button>
            <button
              className="btn primary"
              onClick={async () => {
                if (recovery.trim() && userId) {
                  await store.save(userId, { ...saved, recovery_note: recovery.trim() });
                  runSync();
                }
                go('/');
              }}
            >
              Terminer
            </button>
          </div>
        </Section>
      </div>
    );
  }

  return (
    <div className="screen">
      <h1>Nouvelle séance</h1>
      <SessionForm
        onCancel={() => go('/')}
        onSave={async (data) => {
          if (!userId) throw new Error('Aucun compte actif');
          await store.save(userId, data);
          runSync();
          setSaved(data);
        }}
      />
    </div>
  );
}

/* --------------------------------------------------------------- Historique */
export function HistoryScreen() {
  const sessions = useSessions();
  const [, go] = useRoute();
  const [device, setDevice] = useState('');
  const [muscle, setMuscle] = useState('');
  const [q, setQ] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');

  const filtered = useMemo(() => {
    if (!sessions) return [];
    return sessions.filter((s) => {
      const d = s.data;
      if (device && d.device_type !== device) return false;
      if (muscle && !d.muscles.some((m) => m.muscle_code === muscle)) return false;
      if (q && !`${d.program_name ?? ''} ${d.objective ?? ''} ${d.notes ?? ''}`.toLowerCase().includes(q.toLowerCase())) return false;
      if (from && d.started_at < new Date(from).toISOString()) return false;
      if (to && d.started_at > new Date(to + 'T23:59:59').toISOString()) return false;
      return true;
    });
  }, [sessions, device, muscle, q, from, to]);

  if (!sessions) return <div className="loading">Chargement…</div>;
  const anyFilter = device || muscle || q || from || to;

  return (
    <div className="screen">
      <h1>Historique</h1>
      <div className="filters">
        <select value={device} onChange={(e) => setDevice(e.target.value)} aria-label="Appareil">
          <option value="">Tous les appareils</option>
          {DEVICES.map((d) => <option key={d.type} value={d.type}>{d.label}</option>)}
        </select>
        <select value={muscle} onChange={(e) => setMuscle(e.target.value)} aria-label="Zone musculaire">
          <option value="">Toutes les zones</option>
          {MUSCLES.map((m) => <option key={m.code} value={m.code}>{m.label}</option>)}
        </select>
        <input type="search" placeholder="Programme, note…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="row2">
          <label className="small">Du<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="small">Au<input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
        {anyFilter && <button className="link" onClick={() => { setDevice(''); setMuscle(''); setQ(''); setFrom(''); setTo(''); }}>Effacer les filtres</button>}
      </div>
      <p className="muted small">{filtered.length} séance(s)</p>
      {filtered.map((s) => <SessionCard key={s.id} s={s} onClick={() => go(`/seance/${s.id}`)} />)}
    </div>
  );
}

/* ------------------------------------------------------------ Détail séance */
function metricLabel(key: string) {
  return key.startsWith('perso:') ? key.slice(6) : (METRIC_LABELS[key] ?? key);
}

function fieldText(d: SessionData, f: SyncField): string {
  const v = d[f];
  if (f === 'device_type') return deviceInfo(d.device_type).label;
  if (f === 'started_at') return fmtDateTime(d.started_at);
  if (f === 'duration_seconds') return fmtDuration(d.duration_seconds);
  if (f === 'deleted_at') return v ? 'supprimée' : 'conservée';
  if (f === 'is_demo') return v ? 'oui' : 'non';
  if (f === 'muscles') return d.muscles.map((m) => muscleLabel(m.muscle_code)).join(', ') || '—';
  if (f === 'metrics') return d.metrics.map((m) => `${m.channel_or_electrode ? m.channel_or_electrode + ' : ' : ''}${metricLabel(m.metric_key)} ${m.value_numeric != null ? fmtNum(m.value_numeric) : (m.value_text ?? '')} ${m.unit ?? ''}`).join(' ; ') || '—';
  return v == null || v === '' ? '—' : String(v);
}

function ConflictPanel({ s }: { s: LocalSession }) {
  const { store, runSync } = useApp();
  const fields = (s.conflict?.fields ?? []) as SyncField[];
  const [choice, setChoice] = useState<Record<string, 'local' | 'remote'>>({});
  if (!s.conflict) return null;
  const remote = normalize(s.conflict.remote);
  const local = normalize(s.data);
  return (
    <Section title="Conflit de modification">
      <Notice kind="warn">Cette séance a été modifiée différemment sur deux appareils. Choisissez, pour chaque élément, la version à garder. Rien n’a été écrasé.</Notice>
      {fields.map((f) => (
        <div key={f} className="conflict-field">
          <div className="cf-label">{FIELD_LABELS[f]}</div>
          <label className={`cf-opt ${choice[f] !== 'remote' ? 'on' : ''}`}>
            <input type="radio" name={f} checked={choice[f] !== 'remote'} onChange={() => setChoice((c) => ({ ...c, [f]: 'local' }))} />
            <span><strong>Cet appareil :</strong> {fieldText(local, f)}</span>
          </label>
          <label className={`cf-opt ${choice[f] === 'remote' ? 'on' : ''}`}>
            <input type="radio" name={f} checked={choice[f] === 'remote'} onChange={() => setChoice((c) => ({ ...c, [f]: 'remote' }))} />
            <span><strong>Autre appareil :</strong> {fieldText(remote, f)}</span>
          </label>
        </div>
      ))}
      <button className="btn primary" onClick={async () => { await resolveConflict(store, s.id, choice); runSync(); }}>
        Valider ces choix
      </button>
    </Section>
  );
}

function Revisions({ id }: { id: string }) {
  const { provider, online } = useApp();
  const [rows, setRows] = useState<{ version: number; changed_at: string; snapshot: any }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!provider?.fetchRevisions || !online) return;
    provider.fetchRevisions(id).then(setRows, (e) => setErr(String(e?.message ?? e)));
  }, [id, provider, online]);
  if (!provider) return <p className="muted small">Historique des corrections disponible avec un compte synchronisé.</p>;
  if (!online) return <p className="muted small">Historique des corrections consultable en ligne.</p>;
  if (err) return <p className="muted small">Historique indisponible : {err}</p>;
  if (!rows) return <p className="muted small">Chargement…</p>;
  if (rows.length === 0) return <p className="muted small">Aucune correction : séance jamais modifiée.</p>;
  return (
    <ul className="revisions">
      {rows.map((r) => (
        <li key={r.version}>
          Version {r.version} remplacée le {fmtDateTime(r.changed_at)} — programme : {r.snapshot.program_name ?? '—'}, effort : {r.snapshot.rpe ?? '—'}, douleur : {r.snapshot.pain ?? '—'}
          {r.snapshot.notes ? `, notes : « ${String(r.snapshot.notes).slice(0, 80)} »` : ''}
        </li>
      ))}
    </ul>
  );
}

export function SessionDetailScreen({ id }: { id: string }) {
  const { store, userId, runSync } = useApp();
  const [, go] = useRoute();
  const s = useLiveQuery(() => store.get(id), [id], null as LocalSession | null | undefined);
  const [recovery, setRecovery] = useState<string | null>(null);

  if (s === null) return <div className="loading">Chargement…</div>;
  if (!s || s.user_id !== userId || s.data.deleted_at) {
    return (
      <div className="screen">
        <Notice>Séance introuvable ou supprimée.</Notice>
        <button className="btn" onClick={() => go('/historique')}>Retour à l’historique</button>
      </div>
    );
  }
  const d = s.data;
  const dev = deviceInfo(d.device_type);
  const ems = d.metrics.filter((m) => m.metric_key === 'intensite');
  const other = d.metrics.filter((m) => m.metric_key !== 'intensite');

  return (
    <div className="screen">
      <button className="link back" onClick={() => history.back()}>← Retour</button>
      <h1>
        {dev.icon} {d.program_name || dev.label} {d.is_demo && <span className="badge demo">Démo</span>}
      </h1>
      <p className="muted">{fmtDate(d.started_at)} · {dev.label}</p>
      <SyncBadge s={s} />
      {s.sync_state === 'conflict' && <ConflictPanel s={s} />}

      <dl className="kv">
        <dt>Durée</dt><dd>{fmtDuration(d.duration_seconds)}</dd>
        <dt>Objectif</dt><dd>{d.objective ?? '—'}</dd>
        <dt>Difficulté perçue</dt><dd>{d.rpe != null ? `${d.rpe}/10` : '—'}</dd>
        <dt>Douleur</dt><dd>{d.pain != null ? `${d.pain}/10` : '—'}</dd>
        <dt>Fatigue</dt><dd>{d.fatigue != null ? `${d.fatigue}/10` : '—'}</dd>
        <dt>Zones</dt><dd>{d.muscles.map((m) => muscleLabel(m.muscle_code)).join(', ') || '—'}</dd>
      </dl>

      {ems.length > 0 && (
        <Section title="Intensités">
          <table className="tbl">
            <tbody>
              {ems.map((m, i) => (
                <tr key={i}><td>{m.channel_or_electrode ?? '—'}{m.source === 'photo_ocr' && <span className="src-tag" title="Lue sur la photo puis confirmée">📷</span>}</td><td>{fmtNum(m.value_numeric)} {m.unit}</td></tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">{EMS_INTENSITY_NOTE}</p>
        </Section>
      )}
      {other.length > 0 && (
        <Section title="Mesures">
          <table className="tbl">
            <tbody>
              {other.map((m, i) => (
                <tr key={i}><td>{metricLabel(m.metric_key)}{m.source === 'photo_ocr' && <span className="src-tag" title="Lue sur la photo puis confirmée">📷</span>}</td><td>{m.value_numeric != null ? fmtNum(m.value_numeric) : m.value_text} {m.unit}</td></tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      {d.notes && <Section title="Commentaire"><p className="prewrap">{d.notes}</p></Section>}
      <SessionMediaSection sessionId={d.id} />

      <Section title="Récupération">
        {recovery === null ? (
          <>
            <p className="prewrap">{d.recovery_note ?? <span className="muted">Pas encore renseignée.</span>}</p>
            <button className="btn ghost small" onClick={() => setRecovery(d.recovery_note ?? '')}>
              {d.recovery_note ? 'Compléter' : 'Noter ma récupération'}
            </button>
          </>
        ) : (
          <>
            <textarea rows={3} value={recovery} onChange={(e) => setRecovery(e.target.value)} maxLength={2000} placeholder="ex. le lendemain : courbatures légères aux cuisses" />
            <DictateButton onText={(t) => setRecovery((r) => ((r ?? '').trimEnd() + (r?.trim() ? ' ' : '') + t).slice(0, 2000))} />
            <div className="form-actions">
              <button className="btn ghost" onClick={() => setRecovery(null)}>Annuler</button>
              <button className="btn primary" onClick={async () => { await store.save(userId!, { ...d, recovery_note: recovery.trim() || null }); setRecovery(null); runSync(); }}>
                Enregistrer
              </button>
            </div>
          </>
        )}
      </Section>

      <Section title="Historique des corrections"><Revisions id={s.id} /></Section>

      <div className="form-actions">
        <button
          className="btn danger"
          onClick={async () => {
            if (!confirm('Supprimer cette séance sur tous vos appareils ?')) return;
            await store.remove(userId!, s.id);
            runSync();
            go('/historique');
          }}
        >
          Supprimer
        </button>
        <button className="btn primary" onClick={() => go(`/modifier/${s.id}`)} disabled={s.sync_state === 'conflict'}>
          Modifier
        </button>
      </div>
    </div>
  );
}

export function EditSessionScreen({ id }: { id: string }) {
  const { store, userId, runSync } = useApp();
  const [, go] = useRoute();
  const s = useLiveQuery(() => store.get(id), [id], null as LocalSession | null | undefined);
  // On fige la version initiale pour ne pas réinitialiser le formulaire pendant la saisie
  const [initial, setInitial] = useState<SessionData | null>(null);
  useEffect(() => {
    if (s && !initial) setInitial(s.data);
  }, [s, initial]);
  if (s === null || (s && !initial)) return <div className="loading">Chargement…</div>;
  if (!s || s.user_id !== userId) return <Notice>Séance introuvable.</Notice>;
  return (
    <div className="screen">
      <h1>Modifier la séance</h1>
      <SessionForm
        initial={initial!}
        onCancel={() => history.back()}
        onSave={async (data) => {
          await store.save(userId!, data);
          runSync();
          go(`/seance/${id}`);
        }}
      />
    </div>
  );
}
