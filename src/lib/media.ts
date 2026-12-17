/** Outils pour les photos et les notes vocales (sans dépendance au navigateur, sauf mention). */

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav'
};

/** "audio/webm;codecs=opus" → "audio/webm" */
export const baseMime = (mime: string) => mime.split(';')[0].trim().toLowerCase();

export const extFromMime = (mime: string) => EXT[baseMime(mime)] ?? 'bin';

/** Emplacement du fichier dans le stockage : toujours dans le dossier du propriétaire. */
export const mediaPath = (userId: string, sessionId: string, mediaId: string, mime: string) =>
  `${userId}/${sessionId}/${mediaId}.${extFromMime(mime)}`;

export const MAX_AUDIO_SECONDS = 180;
export const MAX_PHOTOS_PER_SESSION = 6;

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}

export function fmtClock(sec: number) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * Navigateur uniquement : réduit une photo (1600 px max, JPEG) pour économiser
 * l'espace de stockage gratuit (≈ 200 à 400 Ko par photo au lieu de 3 à 6 Mo).
 */
export async function compressPhoto(file: Blob, maxSide = 1600, quality = 0.82): Promise<Blob> {
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'from-image' } as ImageBitmapOptions);
  } catch {
    bmp = await createImageBitmap(file);
  }
  const scale = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * scale));
  const h = Math.max(1, Math.round(bmp.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Traitement de l’image impossible sur cet appareil');
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close?.();
  const out = await new Promise<Blob | null>((res) => canvas.toBlob(res, 'image/jpeg', quality));
  if (!out) throw new Error('Compression de la photo impossible');
  return out;
}

/** Choisit un format d'enregistrement audio pris en charge (Android/Windows : WebM Opus ; iPhone : MP4). */
export function pickAudioMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4']) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return '';
}
