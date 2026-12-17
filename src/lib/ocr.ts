/**
 * Lecture du texte d'une photo, entièrement sur l'appareil (Tesseract, gratuit, sans envoi de la photo).
 * Le premier usage télécharge environ 8 Mo depuis l'application elle-même ; ensuite tout fonctionne hors ligne.
 */
import type { Worker } from 'tesseract.js';

let workerPromise: Promise<Worker> | null = null;
let progressCb: ((p: number, step: string) => void) | null = null;

const STEPS: Record<string, string> = {
  'loading tesseract core': 'Préparation du lecteur…',
  'initializing tesseract': 'Préparation du lecteur…',
  'loading language traineddata': 'Chargement du français…',
  'initializing api': 'Préparation du lecteur…',
  'recognizing text': 'Lecture de la photo…'
};

function getWorker() {
  if (!workerPromise) {
    workerPromise = (async () => {
      const { createWorker } = await import('tesseract.js');
      const base = new URL(import.meta.env.BASE_URL + 'ocr/', window.location.href).href;
      return createWorker(['fra', 'eng'], 1, {
        workerPath: base + 'worker.min.js',
        corePath: base,
        langPath: base,
        gzip: true,
        logger: (m: { status: string; progress: number }) => progressCb?.(m.progress, STEPS[m.status] ?? 'Lecture…')
      });
    })();
    workerPromise.catch(() => (workerPromise = null));
  }
  return workerPromise;
}

export async function readTextFromImage(img: Blob, onProgress?: (p: number, step: string) => void): Promise<string> {
  progressCb = onProgress ?? null;
  try {
    const w = await getWorker();
    const r = await w.recognize(img);
    return r.data.text ?? '';
  } finally {
    progressCb = null;
  }
}
