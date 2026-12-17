// Copie les fichiers de lecture de texte (OCR) dans public/ocr/ pour qu'ils soient servis
// par l'application elle-même : aucun service extérieur, et utilisable hors ligne après le premier usage.
import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const out = join(process.cwd(), 'public', 'ocr');
mkdirSync(out, { recursive: true });

const tess = dirname(require.resolve('tesseract.js/package.json'));
const core = dirname(require.resolve('tesseract.js-core/package.json'));
const fra = dirname(require.resolve('@tesseract.js-data/fra/package.json'));
const eng = dirname(require.resolve('@tesseract.js-data/eng/package.json'));

const files = [
  [join(tess, 'dist', 'worker.min.js'), 'worker.min.js'],
  [join(core, 'tesseract-core-simd-lstm.wasm.js'), 'tesseract-core-simd-lstm.wasm.js'],
  [join(core, 'tesseract-core-lstm.wasm.js'), 'tesseract-core-lstm.wasm.js'],
  [join(fra, '4.0.0_best_int', 'fra.traineddata.gz'), 'fra.traineddata.gz'],
  [join(eng, '4.0.0_best_int', 'eng.traineddata.gz'), 'eng.traineddata.gz']
];
for (const [src, name] of files) {
  if (!existsSync(src)) throw new Error(`Fichier OCR introuvable : ${src}`);
  copyFileSync(src, join(out, name));
}
console.log(`OCR : ${files.length} fichiers copiés dans public/ocr/`);
