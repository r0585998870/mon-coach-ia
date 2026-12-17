/**
 * Extraction assistée : à partir du texte lu sur une photo d'écran (OCR),
 * propose des valeurs. Rien n'est enregistré sans confirmation de l'utilisateur.
 */
import type { DeviceType } from './types';
import { METRIC_TEMPLATES, MUSCLES } from './catalog';

export type SuggestionKind = 'duration' | 'metric' | 'channel' | 'muscle';

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  key: string; // clé de mesure, "duration", libellé de canal ou code muscle
  label: string;
  value: string; // valeur proposée, modifiable avant confirmation
  unit: string;
  source: string; // extrait du texte lu, pour vérifier
}

interface MetricRule {
  key: string;
  words: RegExp; // mots-clés affichés par l'appareil
  unit?: RegExp; // unité qui suit le nombre
}

const NUM = String.raw`(\d{1,4}(?:[.,]\d{1,2})?)`;

const RULES: MetricRule[] = [
  { key: 'vitesse_moy', words: /\b(speed|vitesse|vit|spd)\b/i, unit: /^\s*km\s*\/\s*h\b/i },
  { key: 'distance', words: /\b(dist(ance)?|dst)\b/i, unit: /^\s*km\b(?!\s*\/)/i },
  { key: 'calories_affichees', words: /\b(cal(ories)?|kcal|cals)\b/i, unit: /^\s*k?cal\b/i },
  { key: 'fc_moy', words: /\b(pulse|pouls|fc|hr|heart|bpm|cardio)\b/i, unit: /^\s*bpm\b/i },
  { key: 'cadence', words: /\b(rpm|cadence|tr\/min)\b/i, unit: /^\s*(rpm|tr\s*\/\s*min)\b/i },
  { key: 'resistance', words: /\b(level|niveau|lvl|resistance|résistance|res)\b/i },
  { key: 'inclinaison', words: /\b(incline|inclinaison|incl|pente|grade)\b/i, unit: /^\s*%/ }
];

const TIME_WORDS = /\b(time|temps|dur[ée]e|chrono|elapsed)\b/i;

/** Corrige les confusions classiques de l'OCR dans les nombres (O→0, l→1…), sans toucher aux mots. */
export function cleanOcrText(text: string): string {
  return text
    .replace(/\r/g, '')
    .replace(/(?<=\d)[oO](?=\d|\b)/g, '0')
    .replace(/(?<=\b|\d)[oO](?=\d)/g, '0')
    .replace(/(?<=\d)[lI|](?=\d)/g, '1')
    .replace(/(?<=\d)\s*[.,]\s*(?=\d)/g, '.')
    .replace(/[ \t]+/g, ' ')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

const toNum = (s: string) => Number(s.replace(',', '.'));

function inRange(key: string, device: DeviceType, v: number) {
  const t = METRIC_TEMPLATES[device].find((x) => x.key === key) ?? METRIC_TEMPLATES.velo.find((x) => x.key === key) ?? METRIC_TEMPLATES.tapis.find((x) => x.key === key);
  if (!t) return Number.isFinite(v);
  return Number.isFinite(v) && (t.min == null || v >= t.min) && (t.max == null || v <= t.max);
}

function unitOf(key: string) {
  for (const list of Object.values(METRIC_TEMPLATES)) {
    const t = list.find((x) => x.key === key);
    if (t) return { label: t.label, unit: t.unit };
  }
  return { label: key, unit: '' };
}

/** Durée : "25:30" (min:s) ou "1:05:12" (h:min:s), "25 min". Renvoie des minutes. */
function findDuration(lines: string[]): { minutes: number; source: string } | null {
  const found: { minutes: number; source: string; score: number }[] = [];
  lines.forEach((line, i) => {
    const near = TIME_WORDS.test(line) || (i > 0 && TIME_WORDS.test(lines[i - 1]) && !/\d/.test(lines[i - 1]));
    for (const m of line.matchAll(/\b(\d{1,2}):(\d{2})(?::(\d{2}))?\b/g)) {
      const [a, b, c] = [Number(m[1]), Number(m[2]), m[3] != null ? Number(m[3]) : null];
      if (b > 59 || (c != null && c > 59)) continue;
      const minutes = c != null ? a * 60 + b + c / 60 : a + b / 60;
      if (minutes <= 0 || minutes > 600) continue;
      found.push({ minutes, source: line, score: near ? 2 : 1 });
    }
    for (const m of line.matchAll(/\b(\d{1,3})\s*(?:min|mn)\b/gi)) {
      const minutes = Number(m[1]);
      if (minutes > 0 && minutes <= 600) found.push({ minutes, source: line, score: near ? 2 : 1 });
    }
  });
  if (!found.length) return null;
  found.sort((x, y) => y.score - x.score || y.minutes - x.minutes);
  return found[0];
}

function findMetrics(lines: string[], device: DeviceType): Suggestion[] {
  const out = new Map<string, Suggestion & { score: number }>();
  const add = (key: string, raw: string, source: string, score: number) => {
    const v = toNum(raw);
    if (!inRange(key, device, v)) return;
    const prev = out.get(key);
    if (prev && prev.score >= score) return;
    const { label, unit } = unitOf(key);
    out.set(key, { id: `m:${key}`, kind: 'metric', key, label, value: String(v).replace('.', ','), unit, source, score });
  };

  lines.forEach((line, i) => {
    // 1. Nombre suivi d'une unité : "5.2 km", "120 kcal", "6 km/h"
    for (const m of line.matchAll(new RegExp(NUM, 'g'))) {
      const after = line.slice((m.index ?? 0) + m[0].length);
      for (const r of RULES) if (r.unit?.test(after)) add(r.key, m[1], line, 2);
    }
    // 2. Mot-clé suivi d'un nombre sur la même ligne : "DIST 5.2", "CAL: 120"
    for (const r of RULES) {
      const kw = line.match(new RegExp(r.words.source + String.raw`\s*[:=]?\s*` + NUM, 'i'));
      if (kw) add(r.key, kw[kw.length - 1], line, 3);
    }
    // 3. Mots-clés sur une ligne, valeurs sur la suivante, dans le même ordre (écrans LCD)
    const next = lines[i + 1];
    if (next && !/\d/.test(line)) {
      const words = line.split(/\s{1,}|\|/).filter(Boolean);
      // Un nombre suivi de « : » sans chiffres est une lecture tronquée (ex. « 14: » pour 145) : on ne le propose pas
      const nums = [...next.matchAll(/(\d{1,2}:\d{2}(?::\d{2})?|\d{1,4}(?:\.\d{1,2})?)(:(?!\d))?/g)].map((x) => (x[2] ? null : x[1]));
      if (words.length >= 1 && words.length === nums.length) {
        words.forEach((w, j) => {
          const r = RULES.find((x) => x.words.test(w));
          const v = nums[j];
          if (r && v && !v.includes(':')) add(r.key, v, `${line} / ${next}`, 3);
        });
      }
    }
  });
  // On ne propose que les mesures prévues pour l'appareil (ou toutes pour « autre »)
  const allowed = new Set(METRIC_TEMPLATES[device].map((t) => t.key));
  return [...out.values()]
    .filter((s) => device === 'autre' || allowed.has(s.key))
    .map(({ score: _s, ...s }) => s);
}

/** Compex : "CH1 25", "Canal 2 : 30", ou une ligne de 4 nombres (un par canal). */
function findCompexChannels(lines: string[]): Suggestion[] {
  const res = new Map<number, Suggestion>();
  for (const line of lines) {
    // L'OCR lit parfois « CHA » pour « CH4 » ou « CHl » pour « CH1 »
    for (const m of line.matchAll(/\b(?:ch|canal|can|c|voie)\s*\.?\s*([1-4AaLlIi|])\s*[:=\-]?\s*(\d{1,3})\b/gi)) {
      const ch = /[Aa]/.test(m[1]) ? 4 : /[LlIi|]/.test(m[1]) ? 1 : Number(m[1]);
      const v = Number(m[2]);
      if (v <= 999 && !res.has(ch)) res.set(ch, chan(`Canal ${ch}`, v, line));
    }
  }
  if (res.size === 0) {
    for (const line of lines) {
      const nums = [...line.matchAll(/\b\d{1,3}\b/g)].map((x) => Number(x[0]));
      if (nums.length === 4 && line.replace(/[\d\s|.\-]/g, '').length <= 4 && nums.every((n) => n <= 999)) {
        nums.forEach((v, j) => res.set(j + 1, chan(`Canal ${j + 1}`, v, line)));
        break;
      }
    }
  }
  return [...res.entries()].sort((a, b) => a[0] - b[0]).map(([, s]) => s);
}

function chan(label: string, v: number, source: string): Suggestion {
  return { id: `c:${label}`, kind: 'channel', key: label, label, value: String(v), unit: 'niveau', source };
}

/** Correspondance entre les noms de zones affichés (application E-Motion, notes) et la liste des muscles. */
const ZONE_WORDS: { re: RegExp; muscles: string[]; name: string }[] = [
  { re: /\babdo(s|minaux)?|ventre|abs\b/i, muscles: ['abdominaux'], name: 'Abdominaux' },
  { re: /\boblique/i, muscles: ['obliques'], name: 'Obliques' },
  { re: /\bpecto(s|raux)?|poitrine|chest\b/i, muscles: ['pectoraux'], name: 'Pectoraux' },
  { re: /\bbiceps\b/i, muscles: ['biceps'], name: 'Biceps' },
  { re: /\btriceps\b/i, muscles: ['triceps'], name: 'Triceps' },
  { re: /\bavant-?bras|forearms?\b/i, muscles: ['avant_bras'], name: 'Avant-bras' },
  { re: /\bbras|arms?\b/i, muscles: ['biceps', 'triceps'], name: 'Bras' },
  { re: /\b[ée]paules?|deltoïdes?|deltoides?|shoulders?\b/i, muscles: ['deltoides'], name: 'Épaules' },
  { re: /\btrap[èe]zes?\b/i, muscles: ['trapezes'], name: 'Trapèzes' },
  { re: /\bdorsaux|haut du dos|upper back|lats?\b/i, muscles: ['dorsaux'], name: 'Dorsaux' },
  { re: /\blombaires?|bas du dos|lower back\b/i, muscles: ['lombaires'], name: 'Lombaires' },
  { re: /\bdos|back\b/i, muscles: ['dorsaux', 'lombaires'], name: 'Dos' },
  { re: /\bfessiers?|glutes?|fesses\b/i, muscles: ['fessiers'], name: 'Fessiers' },
  { re: /\bischio|hamstrings?\b/i, muscles: ['ischios'], name: 'Ischio-jambiers' },
  { re: /\bquadri|cuisses?|quads?|thighs?\b/i, muscles: ['quadriceps'], name: 'Cuisses' },
  { re: /\badducteurs?\b/i, muscles: ['adducteurs'], name: 'Adducteurs' },
  { re: /\bmollets?|calves?|calf\b/i, muscles: ['mollets'], name: 'Mollets' }
];

/** E-Motion (application) : "Abdos 45", "Bras : 38 %" → intensité par zone + zone musculaire. */
function findZones(lines: string[]): { channels: Suggestion[]; muscles: string[] } {
  const channels: Suggestion[] = [];
  const muscles = new Set<string>();
  const seen = new Set<string>();
  lines.forEach((line, i) => {
    const zone = ZONE_WORDS.find((z) => z.re.test(line));
    if (!zone) return;
    zone.muscles.forEach((m) => muscles.add(m));
    let m = line.match(/(\d{1,3})\s*%?(?!.*\d)/);
    if (!m && lines[i + 1] && /^\D{0,3}\d{1,3}\s*%?\D{0,3}$/.test(lines[i + 1])) m = lines[i + 1].match(/(\d{1,3})/);
    if (m && Number(m[1]) <= 100 && !seen.has(zone.name)) {
      seen.add(zone.name);
      channels.push(chan(zone.name, Number(m[1]), line));
    }
  });
  return { channels, muscles: [...muscles] };
}

export function extractFromText(rawText: string, device: DeviceType): Suggestion[] {
  const text = cleanOcrText(rawText);
  const lines = text.split('\n');
  const out: Suggestion[] = [];

  const d = findDuration(lines);
  if (d) {
    const min = Math.round(d.minutes * 10) / 10;
    out.push({ id: 'duration', kind: 'duration', key: 'duration', label: 'Durée', value: String(min).replace('.', ','), unit: 'min', source: d.source });
  }

  if (device === 'compex_sp8') out.push(...findCompexChannels(lines));
  if (device === 'emotion_ihome' || device === 'compex_sp8' || device === 'autre') {
    const z = findZones(lines);
    if (device === 'emotion_ihome') out.push(...z.channels);
    for (const code of z.muscles) {
      const label = MUSCLES.find((x) => x.code === code)?.label ?? code;
      out.push({ id: `mu:${code}`, kind: 'muscle', key: code, label: `Zone : ${label}`, value: 'oui', unit: '', source: '' });
    }
  }
  if (device === 'velo' || device === 'tapis' || device === 'autre') out.push(...findMetrics(lines, device));

  return out;
}
