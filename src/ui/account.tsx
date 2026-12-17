import { StorageSettings } from './media';
import { useEffect, useState } from 'react';
import { useApp, LOCAL_USER } from '../app/context';
import { configFromEnv, saveConfig, validateConfig } from '../backend/supabase';
import { buildDemoSessions } from '../lib/demo';
import { download, exportCSV, exportJSON } from '../lib/export';
import { EMS_QUESTIONS, GENERAL_DISCLAIMER, needsMedicalAdvice, type HealthAnswers } from '../lib/safety';
import { fmtDateTime } from '../lib/util';
import { Notice, Section } from './common';

/* ----------------------------------------------------- Connexion au backend */
export function BackendForm({ onDone }: { onDone?: () => void }) {
  const { config, setConfig } = useApp();
  const [url, setUrl] = useState(config?.url ?? '');
  const [key, setKey] = useState(config?.anonKey ?? '');
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const cfg = { url: url.trim().replace(/\/$/, ''), anonKey: key.trim() };
        const v = validateConfig(cfg);
        if (v) return setErr(v);
        saveConfig(cfg);
        setConfig(cfg);
        onDone?.();
      }}
    >
      <label>
        Adresse du projet Supabase (Project URL)
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://xxxx.supabase.co" autoCapitalize="none" autoCorrect="off" />
      </label>
      <label>
        Clé publique (anon / publishable)
        <input value={key} onChange={(e) => setKey(e.target.value)} placeholder="sb_publishable_… ou eyJ…" autoCapitalize="none" autoCorrect="off" />
      </label>
      <p className="muted small">Ces deux valeurs sont publiques par conception. Ne collez jamais ici la clé « secret » ou « service_role ».</p>
      {err && <Notice kind="danger">{err}</Notice>}
      <button className="btn primary" type="submit">Enregistrer la connexion</button>
    </form>
  );
}

/* ------------------------------------------------------------ Authentification */
export function AuthScreen() {
  const { sb, setLocalMode, config } = useApp();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'danger'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!sb) return;
    setBusy(true);
    setMsg(null);
    try {
      if (mode === 'login') {
        const { error } = await sb.auth.signInWithPassword({ email, password });
        if (error) throw error;
      } else if (mode === 'signup') {
        if (password.length < 10) throw new Error('Choisissez un mot de passe d’au moins 10 caractères.');
        const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin + window.location.pathname } });
        if (error) throw error;
        if (!data.session) setMsg({ kind: 'ok', text: 'Compte créé. Ouvrez l’e-mail de confirmation reçu, cliquez sur le lien, puis revenez vous connecter ici.' });
      } else {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin + window.location.pathname });
        if (error) throw error;
        setMsg({ kind: 'ok', text: 'Si ce compte existe, un e-mail de réinitialisation a été envoyé.' });
      }
    } catch (err: any) {
      const m = String(err?.message ?? err);
      setMsg({
        kind: 'danger',
        text: /Invalid login/i.test(m) ? 'E-mail ou mot de passe incorrect.' : /Email not confirmed/i.test(m) ? 'Adresse e-mail pas encore confirmée : cliquez sur le lien reçu par e-mail.' : /fetch/i.test(m) ? 'Pas de connexion Internet. Réessayez plus tard.' : m
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="screen auth">
      <div className="brand-big">Mon Coach IA</div>
      <p className="muted">Votre carnet d’entraînement, sur téléphone et ordinateur.</p>
      {!config ? (
        <Section title="Connexion au serveur">
          <BackendForm />
        </Section>
      ) : (
        <form className="form" onSubmit={submit}>
          <h2>{mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer mon compte' : 'Mot de passe oublié'}</h2>
          <label>
            E-mail
            <input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
          </label>
          {mode !== 'reset' && (
            <label>
              Mot de passe
              <input type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </label>
          )}
          {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
          <button className="btn primary" disabled={busy}>
            {busy ? 'Patientez…' : mode === 'login' ? 'Se connecter' : mode === 'signup' ? 'Créer le compte' : 'Envoyer le lien'}
          </button>
          <div className="auth-links">
            {mode !== 'login' && <button type="button" className="link" onClick={() => setMode('login')}>J’ai déjà un compte</button>}
            {mode !== 'signup' && <button type="button" className="link" onClick={() => setMode('signup')}>Créer un compte</button>}
            {mode !== 'reset' && <button type="button" className="link" onClick={() => setMode('reset')}>Mot de passe oublié</button>}
          </div>
        </form>
      )}
      <hr />
      <button className="btn ghost" onClick={() => setLocalMode(true)}>
        Continuer sans compte (données sur cet appareil uniquement)
      </button>
    </div>
  );
}

/* --------------------------------------------------------------- Accueil santé */
export function OnboardingScreen({ onDone }: { onDone: () => void }) {
  const { store, userId, sb, authSession } = useApp();
  const [answers, setAnswers] = useState<HealthAnswers>({});
  const [step, setStep] = useState<'questions' | 'result'>('questions');
  const flagged = needsMedicalAdvice(answers);
  const complete = EMS_QUESTIONS.every((q) => answers[q.id]);

  async function finish() {
    const payload = { answers, completed_at: new Date().toISOString() };
    await store.setMeta(`onboarding:${userId}`, payload);
    if (sb && authSession) {
      // Sauvegarde dans le profil (privé, protégé par RLS) pour ne pas reposer les questions sur l'autre appareil
      const { data } = await sb.from('profiles').select('settings').eq('id', authSession.user.id).maybeSingle();
      await sb.from('profiles').update({ settings: { ...(data?.settings ?? {}), onboarding: payload } }).eq('id', authSession.user.id);
    }
    onDone();
  }

  return (
    <div className="screen">
      <h1>Avant de commencer</h1>
      <Notice>{GENERAL_DISCLAIMER}</Notice>
      {step === 'questions' ? (
        <>
          <p>Quelques questions de sécurité liées à l’électrostimulation. Vos réponses restent privées.</p>
          {EMS_QUESTIONS.map((q) => (
            <fieldset key={q.id} className="q">
              <legend>{q.text}</legend>
              <div className="seg">
                {(['oui', 'non', 'nsp'] as const).map((v) => (
                  <button type="button" key={v} className={answers[q.id] === v ? 'on' : ''} aria-pressed={answers[q.id] === v} onClick={() => setAnswers((a) => ({ ...a, [q.id]: v }))}>
                    {v === 'nsp' ? 'Je ne sais pas' : v === 'oui' ? 'Oui' : 'Non'}
                  </button>
                ))}
              </div>
            </fieldset>
          ))}
          <button className="btn primary" disabled={!complete} onClick={() => setStep('result')}>Continuer</button>
        </>
      ) : (
        <>
          {flagged.length > 0 ? (
            <Notice kind="warn">
              <p>
                <strong>Demandez l’avis de votre médecin avant toute séance d’électrostimulation.</strong> Vos réponses à ces points peuvent constituer une contre-indication :
              </p>
              <ul>{flagged.map((f) => <li key={f}>{f}</li>)}</ul>
              <p>Consultez aussi la notice de votre Compex et de votre combinaison E-Motion.</p>
            </Notice>
          ) : (
            <Notice kind="ok">Aucun point de vigilance signalé. Respectez néanmoins la notice de vos appareils et arrêtez en cas de douleur inhabituelle.</Notice>
          )}
          <p className="muted small">Vous pourrez revoir ces questions dans Réglages.</p>
          <div className="form-actions">
            <button className="btn ghost" onClick={() => setStep('questions')}>Modifier mes réponses</button>
            <button className="btn primary" onClick={finish}>J’ai compris</button>
          </div>
        </>
      )}
    </div>
  );
}

export function useOnboardingDone(): [boolean | null, () => void] {
  const { store, userId, sb, authSession } = useApp();
  const [done, setDone] = useState<boolean | null>(null);
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    (async () => {
      const local = await store.getMeta(`onboarding:${userId}`, null);
      if (local) return alive && setDone(true);
      if (sb && authSession && navigator.onLine) {
        const { data } = await sb.from('profiles').select('settings').eq('id', authSession.user.id).maybeSingle();
        const remote = (data?.settings as any)?.onboarding;
        if (remote) {
          await store.setMeta(`onboarding:${userId}`, remote);
          return alive && setDone(true);
        }
      }
      if (alive) setDone(false);
    })().catch(() => alive && setDone(false));
    return () => {
      alive = false;
    };
  }, [userId, store, sb, authSession]);
  return [done, () => setDone(true)];
}

/* ------------------------------------------------------------------ Réglages */
export function SettingsScreen({ onRedoOnboarding }: { onRedoOnboarding: () => void }) {
  const app = useApp();
  const { store, userId, email, sb, authSession, sync, runSync, engine, online, config, setConfig, setLocalMode } = app;
  const [localCount, setLocalCount] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  const [showBackend, setShowBackend] = useState(false);
  const [persisted, setPersisted] = useState<boolean | null>(null);

  useEffect(() => {
    if (authSession) store.db.sessions.where('user_id').equals(LOCAL_USER).count().then(setLocalCount);
    navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, [authSession, store]);

  const report = sync.lastReport;

  return (
    <div className="screen">
      <h1>Réglages</h1>
      {msg && <Notice kind="ok">{msg}</Notice>}

      <Section title="Compte">
        {authSession ? (
          <>
            <p>Connecté : <strong>{email}</strong></p>
            <button className="btn ghost" onClick={async () => { if (confirm('Se déconnecter ? Les séances non synchronisées resteront sur cet appareil.')) await sb!.auth.signOut(); }}>
              Se déconnecter
            </button>
          </>
        ) : (
          <>
            <p>Mode local : vos séances restent sur cet appareil et ne sont pas synchronisées.</p>
            {config && <button className="btn primary" onClick={() => setLocalMode(false)}>Me connecter / créer un compte</button>}
          </>
        )}
        {authSession && localCount > 0 && (
          <Notice kind="warn">
            {localCount} séance(s) enregistrée(s) en mode local sur cet appareil.{' '}
            <button className="link" onClick={async () => { const n = await store.adoptLocalSessions(LOCAL_USER, authSession.user.id); setLocalCount(0); setMsg(`${n} séance(s) rattachée(s) à votre compte.`); runSync(); }}>
              Les rattacher à mon compte
            </button>
          </Notice>
        )}
      </Section>

      {authSession && (
        <Section title="Synchronisation">
          <p>
            {online ? 'En ligne' : 'Hors ligne'} · dernière synchro : {sync.lastSyncAt ? fmtDateTime(sync.lastSyncAt) : 'jamais'}
          </p>
          {report && (report.errors.length > 0 ? <Notice kind="danger">Erreur : {report.errors[0]}</Notice> : report.conflicts > 0 ? <Notice kind="warn">{report.conflicts} conflit(s) à résoudre dans l’historique.</Notice> : null)}
          <div className="btn-row">
            <button className="btn primary" disabled={sync.running || !online} onClick={runSync}>{sync.running ? 'Synchronisation…' : 'Synchroniser maintenant'}</button>
            <button className="btn ghost" disabled={sync.running || !online} onClick={async () => { await engine?.resetCursor(); await app.mediaSync?.resetCursor(); await runSync(); setMsg('Resynchronisation complète effectuée.'); }}>
              Tout resynchroniser
            </button>
          </div>
          <p className="muted small">La synchronisation a lieu à l’ouverture de l’application, au retour du réseau et toutes les 2 minutes quand l’application est ouverte. Elle n’a pas lieu lorsque l’application est fermée.</p>
        </Section>
      )}

      <Section title="Photos et notes vocales">
        <StorageSettings />
      </Section>

      <Section title="Sauvegarde et export">
        <div className="btn-row">
          <button className="btn ghost" onClick={async () => download(`mon-coach-ia-${new Date().toISOString().slice(0, 10)}.json`, exportJSON(await store.list(userId!, { includeDeleted: true }), await store.db.media.where('user_id').equals(userId!).toArray()), 'application/json')}>
            Exporter (JSON)
          </button>
          <button className="btn ghost" onClick={async () => download(`mon-coach-ia-${new Date().toISOString().slice(0, 10)}.csv`, exportCSV(await store.list(userId!)), 'text/csv;charset=utf-8')}>
            Exporter (CSV / Excel)
          </button>
        </div>
        {persisted === false && (
          <button className="link" onClick={async () => setPersisted((await navigator.storage?.persist?.()) ?? false)}>
            Protéger les données locales contre le nettoyage automatique du navigateur
          </button>
        )}
      </Section>

      <Section title="Données de démonstration">
        <p className="muted small">Exemples fictifs, marqués « Démo », pour découvrir l’application. Ils ne correspondent à aucune séance réelle.</p>
        <div className="btn-row">
          <button className="btn ghost" onClick={async () => { for (const s of buildDemoSessions()) await store.save(userId!, s); runSync(); setMsg('Données de démonstration ajoutées.'); }}>
            Ajouter des exemples
          </button>
          <button className="btn ghost" onClick={async () => { const rows = (await store.list(userId!)).filter((r) => r.data.is_demo); for (const r of rows) await store.remove(userId!, r.id); runSync(); setMsg(`${rows.length} exemple(s) supprimé(s).`); }}>
            Supprimer les exemples
          </button>
        </div>
      </Section>

      <Section title="Santé et précautions">
        <p className="muted small">{GENERAL_DISCLAIMER}</p>
        <button className="btn ghost" onClick={onRedoOnboarding}>Revoir le questionnaire de sécurité</button>
      </Section>

      <Section title="Serveur">
        {configFromEnv() ? (
          <p className="muted small">Serveur configuré lors de l’installation : {config?.url}</p>
        ) : showBackend ? (
          <BackendForm onDone={() => setShowBackend(false)} />
        ) : (
          <>
            <p className="muted small">{config ? `Connecté à ${config.url}` : 'Aucun serveur configuré (mode local).'}</p>
            <div className="btn-row">
              <button className="btn ghost" onClick={() => setShowBackend(true)}>{config ? 'Changer' : 'Configurer'}</button>
              {config && <button className="btn ghost" onClick={() => { if (confirm('Oublier ce serveur sur cet appareil ?')) { saveConfig(null); setConfig(null); } }}>Oublier</button>}
            </div>
          </>
        )}
      </Section>

      <Section title="Assistant IA">
        <p className="muted small">Prévu en phase 4 (analyse de photos, transcription, conseils), avec un plafond strict de 5 €/mois contrôlé par le serveur. Aucun appel payant n’est effectué dans cette version.</p>
      </Section>

      <p className="muted small center">Mon Coach IA — version {__APP_VERSION__} (phase 1)</p>
    </div>
  );
}
