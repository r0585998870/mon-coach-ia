// Vérifie qu'aucune clé secrète ne se trouve dans le code source ni dans l'application compilée.
import { readdirSync, readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const PATTERNS = [
  [/sk-(proj-)?[A-Za-z0-9_-]{20,}/, 'clé OpenAI'],
  [/sb_secret_[A-Za-z0-9_-]{10,}/, 'clé secrète Supabase'],
  [/eyJ[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]*c2VydmljZV9yb2xl[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+/, 'clé service_role Supabase'],
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'clé privée']
];
const roots = ['src', 'public', 'dist', 'supabase', 'index.html'].filter(existsSync);
const found = [];
function walk(p) {
  if (statSync(p).isDirectory()) return readdirSync(p).forEach((f) => walk(join(p, f)));
  if (/\.(png|jpg|ico|woff2?)$/.test(p)) return;
  const txt = readFileSync(p, 'utf8');
  for (const [re, label] of PATTERNS) if (re.test(txt)) found.push(`${p} : ${label}`);
}
roots.forEach(walk);
if (found.length) {
  console.error('SECRET DÉTECTÉ :\n  ' + found.join('\n  '));
  process.exit(1);
}
console.log(`Aucun secret détecté (${roots.join(', ')}).`);
