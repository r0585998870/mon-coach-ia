import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useApp } from '../app/context';
import type { LocalMedia, MediaKind } from '../lib/types';
import type { Suggestion } from '../lib/extract';
import { MAX_AUDIO_SECONDS, fmtBytes, fmtClock, pickAudioMime } from '../lib/media';
import { uuid } from '../lib/util';
import { Notice } from './common';

/** Média pas encore enregistré (dans le formulaire). */
export interface DraftMedia {
  id: string;
  type: MediaKind;
  mime_type: string;
  data: ArrayBuffer;
  duration_seconds: number | null;
  ocr_text: string | null;
}

type AnyMedia = Pick<LocalMedia, 'id' | 'type' | 'mime_type' | 'duration_seconds' | 'ocr_text'> & { data: ArrayBuffer | null };

function useObjectUrl(data: ArrayBuffer | null, mime: string) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!data) return setUrl(null);
    const u = URL.createObjectURL(new Blob([data], { type: mime }));
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [data, mime]);
  return url;
}

/* ------------------------------------------------------------------ Dictée (texte) */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SpeechRec: any = typeof window !== 'undefined' ? (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition : null;

export const dictationSupported = () => Boolean(SpeechRec);

/** Bouton « Dicter » : la parole est écrite dans le champ (reconnaissance vocale du navigateur, gratuite). */
export function DictateButton({ onText, label = 'Dicter' }: { onText: (t: string) => void; label?: string }) {
  const [on, setOn] = useState(false);
  const [interim, setInterim] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const rec = useRef<any>(null);

  useEffect(() => () => rec.current?.abort?.(), []);
  if (!SpeechRec) return null;

  const start = () => {
    setErr(null);
    if (!navigator.onLine) return setErr('La dictée a besoin d’Internet. Hors ligne, enregistrez plutôt une note vocale.');
    const r = new SpeechRec();
    r.lang = 'fr-FR';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e: any) => {
      let tmp = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) onText(res[0].transcript.trim());
        else tmp += res[0].transcript;
      }
      setInterim(tmp);
    };
    r.onerror = (e: any) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setErr('Micro refusé : autorisez le micro pour cette application dans les réglages du navigateur.');
      else if (e.error === 'network') setErr('La dictée a besoin d’Internet.');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') setErr('Dictée interrompue (' + e.error + ').');
    };
    r.onend = () => {
      setOn(false);
      setInterim('');
    };
    rec.current = r;
    try {
      r.start();
      setOn(true);
    } catch {
      setErr('Dictée indisponible.');
    }
  };

  return (
    <div className="dictate">
      <button type="button" className={`btn small ${on ? 'rec' : 'ghost'}`} onClick={() => (on ? rec.current?.stop() : start())}>
        {on ? '⏹ Arrêter la dictée' : `🎤 ${label}`}
      </button>
      {on && <span className="muted small">{interim || 'Je vous écoute…'}</span>}
      {err && <span className="small warn-text">{err}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ Note vocale (audio) */
export function VoiceRecorder({ onDone }: { onDone: (d: DraftMedia) => void }) {
  const [state, setState] = useState<'idle' | 'rec'>('idle');
  const [secs, setSecs] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const recRef = useRef<MediaRecorder | null>(null);
  const timer = useRef<number | null>(null);
  const startedAt = useRef(0);

  useEffect(
    () => () => {
      if (timer.current) window.clearInterval(timer.current);
      if (recRef.current?.state === 'recording') recRef.current.stop();
    },
    []
  );

  const mime = pickAudioMime();
  if (mime === null || !navigator.mediaDevices?.getUserMedia) {
    return <p className="muted small">L’enregistrement audio n’est pas disponible sur ce navigateur.</p>;
  }

  const stop = () => recRef.current?.state === 'recording' && recRef.current.stop();

  const start = async () => {
    setErr(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      return setErr('Micro refusé ou introuvable : autorisez le micro pour cette application.');
    }
    const chunks: BlobPart[] = [];
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : undefined);
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      if (timer.current) window.clearInterval(timer.current);
      setState('idle');
      const type = rec.mimeType || mime || 'audio/webm';
      const blob = new Blob(chunks, { type });
      const duration = Math.round((Date.now() - startedAt.current) / 1000);
      if (blob.size === 0 || duration < 1) return setErr('Enregistrement trop court.');
      onDone({ id: uuid(), type: 'audio', mime_type: type, data: await blob.arrayBuffer(), duration_seconds: duration, ocr_text: null });
    };
    recRef.current = rec;
    rec.start(1000);
    startedAt.current = Date.now();
    setSecs(0);
    setState('rec');
    timer.current = window.setInterval(() => {
      const s = (Date.now() - startedAt.current) / 1000;
      setSecs(s);
      if (s >= MAX_AUDIO_SECONDS) stop();
    }, 250);
  };

  return (
    <div className="recorder">
      {state === 'idle' ? (
        <button type="button" className="btn ghost small" onClick={start}>🎙️ Note vocale</button>
      ) : (
        <button type="button" className="btn small rec" onClick={stop}>
          ⏹ Arrêter · {fmtClock(secs)} / {fmtClock(MAX_AUDIO_SECONDS)}
        </button>
      )}
      {err && <span className="small warn-text">{err}</span>}
    </div>
  );
}

/* ------------------------------------------------------------------ Photo */
export function PhotoButtons({ onPicked, disabled }: { onPicked: (f: File) => void; disabled?: boolean }) {
  const cam = useRef<HTMLInputElement>(null);
  const gal = useRef<HTMLInputElement>(null);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) onPicked(f);
  };
  return (
    <>
      <button type="button" className="btn ghost small" disabled={disabled} onClick={() => cam.current?.click()}>📷 Photo de l’écran</button>
      <button type="button" className="btn ghost small" disabled={disabled} onClick={() => gal.current?.click()}>🖼️ Choisir une image</button>
      <input ref={cam} type="file" accept="image/*" capture="environment" hidden onChange={pick} />
      <input ref={gal} type="file" accept="image/*" hidden onChange={pick} />
    </>
  );
}

/* ------------------------------------------------------------------ Valeurs lues : confirmation */
export function SuggestionPanel({
  suggestions,
  ocrText,
  onApply,
  onDismiss
}: {
  suggestions: Suggestion[];
  ocrText: string;
  onApply: (s: Suggestion[]) => void;
  onDismiss: () => void;
}) {
  const [items, setItems] = useState(() => suggestions.map((s) => ({ ...s, on: true })));
  const chosen = items.filter((s) => s.on && s.value.trim());
  return (
    <div className="suggest card">
      <strong>Valeurs lues sur la photo</strong>
      {items.length === 0 ? (
        <p className="muted small">Aucune valeur reconnue avec certitude. Saisissez-les à la main ; la photo reste jointe à la séance.</p>
      ) : (
        <>
          <p className="muted small">Vérifiez chaque valeur avec l’écran de l’appareil. Seules les lignes cochées seront reprises.</p>
          {items.map((s, i) => (
            <div key={s.id} className={`sg-row ${s.on ? '' : 'off'}`}>
              <input
                type="checkbox"
                aria-label={`Reprendre ${s.label}`}
                checked={s.on}
                onChange={(e) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))}
              />
              <span className="sg-label">{s.label}</span>
              {s.kind === 'muscle' ? (
                <span className="muted small">à cocher</span>
              ) : (
                <span className="sg-val">
                  <input
                    aria-label={`Valeur ${s.label}`}
                    inputMode="decimal"
                    value={s.value}
                    onChange={(e) => setItems((xs) => xs.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))}
                  />
                  <span className="muted small">{s.unit}</span>
                </span>
              )}
            </div>
          ))}
        </>
      )}
      {ocrText.trim() && (
        <details>
          <summary className="small muted">Texte lu sur la photo</summary>
          <pre className="ocr-text">{ocrText.trim()}</pre>
        </details>
      )}
      <div className="form-actions">
        <button type="button" className="btn ghost small" onClick={onDismiss}>Ignorer</button>
        {items.length > 0 && (
          <button type="button" className="btn primary small" disabled={!chosen.length} onClick={() => onApply(chosen)}>
            Reprendre {chosen.length} valeur{chosen.length > 1 ? 's' : ''}
          </button>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ Affichage */
function PhotoTile({ m, onRemove }: { m: AnyMedia; onRemove?: () => void }) {
  const url = useObjectUrl(m.data, m.mime_type);
  const [big, setBig] = useState(false);
  return (
    <figure className="m-tile">
      {big && url && (
        <div className="lightbox" role="dialog" aria-label="Photo agrandie" onClick={() => setBig(false)}>
          <img src={url} alt="Photo agrandie" />
          <button type="button" className="btn small">Fermer</button>
        </div>
      )}
      {url ? (
        <button type="button" className="m-open" aria-label="Agrandir la photo" onClick={() => setBig(true)}>
          <img src={url} alt="Photo de l’écran de l’appareil" loading="lazy" />
        </button>
      ) : (
        <div className="m-missing">📷<span className="small muted">disponible en ligne</span></div>
      )}
      {onRemove && <button type="button" className="m-remove" aria-label="Retirer la photo" onClick={onRemove}>×</button>}
    </figure>
  );
}

function AudioRow({ m, onRemove }: { m: AnyMedia; onRemove?: () => void }) {
  const url = useObjectUrl(m.data, m.mime_type);
  return (
    <div className="m-audio">
      {url ? <audio controls preload="metadata" src={url} /> : <span className="muted small">🎙️ Note vocale disponible en ligne</span>}
      <span className="muted small">{m.duration_seconds != null ? fmtClock(m.duration_seconds) : ''}</span>
      {onRemove && <button type="button" className="icon-btn" aria-label="Retirer la note vocale" onClick={onRemove}>×</button>}
    </div>
  );
}

export function MediaList({ items, onRemove }: { items: AnyMedia[]; onRemove?: (id: string) => void }) {
  const photos = items.filter((m) => m.type === 'photo');
  const audios = items.filter((m) => m.type === 'audio');
  return (
    <>
      {photos.length > 0 && (
        <div className="m-grid">
          {photos.map((m) => <PhotoTile key={m.id} m={m} onRemove={onRemove && (() => onRemove(m.id))} />)}
        </div>
      )}
      {audios.map((m) => <AudioRow key={m.id} m={m} onRemove={onRemove && (() => onRemove(m.id))} />)}
    </>
  );
}

/** Médias enregistrés d'une séance : téléchargés à la demande quand ils viennent d'un autre appareil. */
export function useSessionMedia(sessionId: string | null) {
  const { media, userId, mediaSync, online } = useApp();
  const rows = useLiveQuery(
    () => (userId && sessionId ? media.forSession(userId, sessionId) : Promise.resolve([] as LocalMedia[])),
    [userId, sessionId],
    [] as LocalMedia[]
  );
  const missing = rows.filter((m) => !m.data && m.uploaded).map((m) => m.id).join(',');
  useEffect(() => {
    if (!missing || !mediaSync || !online) return;
    for (const id of missing.split(',')) mediaSync.ensureData(id).catch(() => undefined);
  }, [missing, mediaSync, online]);
  return rows;
}

export function SessionMediaSection({ sessionId }: { sessionId: string }) {
  const rows = useSessionMedia(sessionId);
  if (!rows.length) return null;
  const ocr = rows.filter((m) => m.ocr_text);
  return (
    <section className="section">
      <div className="section-head"><h2>Photos et notes vocales</h2></div>
      <MediaList items={rows} />
      {rows.some((m) => m.sync_state === 'pending') && <p className="muted small">En attente d’envoi vers vos autres appareils.</p>}
      {ocr.length > 0 && (
        <details>
          <summary className="small muted">Texte lu sur les photos</summary>
          {ocr.map((m) => <pre key={m.id} className="ocr-text">{m.ocr_text}</pre>)}
        </details>
      )}
    </section>
  );
}

export function StorageSettings() {
  const { media, userId, sync, authSession } = useApp();
  const usage = useLiveQuery(() => (userId ? media.localUsage(userId) : Promise.resolve(null)), [userId], null);
  const [freed, setFreed] = useState<number | null>(null);
  if (!usage) return null;
  return (
    <>
      {sync.mediaReport?.schemaMissing && (
        <Notice kind="warn">
          <p><strong>Mise à jour du serveur à faire (une seule fois).</strong></p>
          <p>Vos photos et notes vocales restent sur cet appareil tant que le serveur n’a pas reçu la mise à jour « 0002 ». Voir le guide d’installation, section « Phase 2 ».</p>
        </Notice>
      )}
      <p className="small">
        {usage.photos} photo(s), {usage.audios} note(s) vocale(s). Sur cet appareil : {fmtBytes(usage.bytesOnDevice)}.
      </p>
      {authSession && (
        <>
          <button
            className="btn ghost small"
            onClick={async () => setFreed(await media.freeSynced(userId!))}
          >
            Libérer l’espace sur cet appareil
          </button>
          <p className="muted small">Retire de cet appareil les fichiers déjà sauvegardés sur le serveur. Ils se re-téléchargent quand vous les ouvrez.</p>
          {freed != null && <Notice kind="ok">{freed} fichier(s) retiré(s) de cet appareil.</Notice>}
        </>
      )}
    </>
  );
}
