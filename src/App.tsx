import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useApp, useRoute } from './app/context';
import { AuthScreen, OnboardingScreen, SettingsScreen, useOnboardingDone } from './ui/account';
import { EditSessionScreen, HistoryScreen, HomeScreen, NewSessionScreen, SessionDetailScreen } from './ui/screens';

function SyncChip() {
  const { authSession, online, sync, store, media, userId, runSync } = useApp();
  const pending = useLiveQuery(
    async () => (userId ? (await store.pendingCount(userId)) + (sync.mediaReport?.schemaMissing ? 0 : await media.pendingCount(userId)) : 0),
    [userId, sync.mediaReport?.schemaMissing],
    0
  );
  if (!authSession) return <span className="chip-status local">Local</span>;
  if (!online) return <span className="chip-status off">Hors ligne{pending ? ` · ${pending} en attente` : ''}</span>;
  if (sync.running) return <span className="chip-status run">Synchro…</span>;
  if (sync.lastReport?.errors.length || sync.mediaReport?.errors.length) return <button className="chip-status err" onClick={runSync}>Erreur de synchro · réessayer</button>;
  if (pending) return <button className="chip-status warn" onClick={runSync}>{pending} en attente</button>;
  return <span className="chip-status ok">Synchronisé</span>;
}

function UpdateBanner() {
  const {
    needRefresh: [needRefresh],
    updateServiceWorker
  } = useRegisterSW();
  if (!needRefresh) return null;
  return (
    <div className="update-banner">
      Une nouvelle version est disponible.
      <button className="btn small primary" onClick={() => updateServiceWorker(true)}>Mettre à jour</button>
    </div>
  );
}

const NAV = [
  { to: '/', label: 'Accueil', icon: '🏠' },
  { to: '/nouvelle', label: 'Séance', icon: '➕' },
  { to: '/historique', label: 'Historique', icon: '📋' },
  { to: '/reglages', label: 'Réglages', icon: '⚙️' }
];

export default function App() {
  const { authReady, userId, config, authSession, wantsLocal } = useApp();
  const [route, go] = useRoute();
  const [onboarded, markOnboarded] = useOnboardingDone();
  const [redo, setRedo] = useState(false);

  useEffect(() => {
    // Demande au navigateur de ne pas effacer les données locales (Android notamment)
    navigator.storage?.persist?.().catch(() => undefined);
  }, []);

  if (!authReady) return <div className="loading">Chargement…</div>;
  if (config && !authSession && !wantsLocal) return <AuthScreen />;
  if (!userId) return <AuthScreen />;
  if (onboarded === null) return <div className="loading">Chargement…</div>;
  if (!onboarded || redo) return <OnboardingScreen onDone={() => { markOnboarded(); setRedo(false); go('/'); }} />;

  let screen;
  const [, seg, id] = route.split('/');
  if (seg === 'nouvelle') screen = <NewSessionScreen key={route} />;
  else if (seg === 'historique') screen = <HistoryScreen />;
  else if (seg === 'seance' && id) screen = <SessionDetailScreen id={id} />;
  else if (seg === 'modifier' && id) screen = <EditSessionScreen id={id} />;
  else if (seg === 'reglages') screen = <SettingsScreen onRedoOnboarding={() => setRedo(true)} />;
  else screen = <HomeScreen />;

  const active = '/' + (seg ?? '');
  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={() => go('/')}>Mon Coach IA</button>
        <SyncChip />
      </header>
      <UpdateBanner />
      <main>{screen}</main>
      <nav className="bottomnav">
        {NAV.map((n) => (
          <button key={n.to} className={active === n.to || (n.to === '/' && active === '/') ? 'on' : ''} onClick={() => go(n.to)}>
            <span aria-hidden>{n.icon}</span>
            {n.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
