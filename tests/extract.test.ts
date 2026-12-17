import { describe, it, expect } from 'vitest';
import { cleanOcrText, extractFromText } from '../src/lib/extract';

const pick = (s: ReturnType<typeof extractFromText>, key: string) => s.find((x) => x.key === key)?.value;

describe('Extraction depuis le texte lu sur une photo', () => {
  it('tapis : unités et mots-clés', () => {
    const s = extractFromText('TIME 25:30\nDIST 2.45 km\nSPEED 6.0 km/h\nCAL 145\nINCLINE 3.5 %', 'tapis');
    expect(pick(s, 'duration')).toBe('25,5');
    expect(pick(s, 'distance')).toBe('2,45');
    expect(pick(s, 'vitesse_moy')).toBe('6');
    expect(pick(s, 'calories_affichees')).toBe('145');
    expect(pick(s, 'inclinaison')).toBe('3,5');
  });

  it('vélo : libellés au-dessus des valeurs (écran LCD)', () => {
    const s = extractFromText('TIME SPEED DIST CAL\n32:10 18.5 9.87 210\nPULSE 128 RPM 72', 'velo');
    expect(pick(s, 'duration')).toBe('32,2');
    expect(pick(s, 'vitesse_moy')).toBe('18,5');
    expect(pick(s, 'distance')).toBe('9,87');
    expect(pick(s, 'calories_affichees')).toBe('210');
    expect(pick(s, 'fc_moy')).toBe('128');
    expect(pick(s, 'cadence')).toBe('72');
  });

  it('écarte les valeurs impossibles', () => {
    const s = extractFromText('SPEED 950 km/h\nPULSE 12', 'velo');
    expect(pick(s, 'vitesse_moy')).toBeUndefined();
    expect(pick(s, 'fc_moy')).toBeUndefined();
  });

  it('Compex : canaux nommés ou ligne de 4 nombres', () => {
    const a = extractFromText('Endurance\nCH1 25 CH2 27\nCH3 24 CH4 26\n24:00', 'compex_sp8');
    expect(a.filter((x) => x.kind === 'channel').map((x) => `${x.key}=${x.value}`)).toEqual(['Canal 1=25', 'Canal 2=27', 'Canal 3=24', 'Canal 4=26']);
    expect(pick(a, 'duration')).toBe('24');
    const b = extractFromText('Force\n31 33 30 32', 'compex_sp8');
    expect(b.filter((x) => x.kind === 'channel')).toHaveLength(4);
  });

  it('E-Motion : intensité par zone et zones musculaires', () => {
    const s = extractFromText('Programme Renforcement\nAbdos 45 %\nBas du dos 38\nCuisses: 52%\nAvant-bras 20\nDurée 20:00', 'emotion_ihome');
    const ch = s.filter((x) => x.kind === 'channel').map((x) => `${x.key}=${x.value}`);
    expect(ch).toEqual(['Abdominaux=45', 'Lombaires=38', 'Cuisses=52', 'Avant-bras=20']);
    const mu = s.filter((x) => x.kind === 'muscle').map((x) => x.key).sort();
    expect(mu).toEqual(['abdominaux', 'avant_bras', 'lombaires', 'quadriceps']);
    expect(pick(s, 'duration')).toBe('20');
  });

  it('corrige les confusions de lecture (O pour 0, virgule)', () => {
    expect(cleanOcrText('DIST 1O,5 km')).toBe('DIST 10.5 km');
    const s = extractFromText('DIST 1O,5 km', 'tapis');
    expect(pick(s, 'distance')).toBe('10,5');
  });

  it('texte sans rapport : aucune proposition', () => {
    expect(extractFromText('Bonjour', 'velo')).toEqual([]);
  });
});

describe('Textes réellement lus par l’OCR sur des captures de test', () => {
  it('Compex : « CHA » lu à la place de « CH4 »', () => {
    const s = extractFromText('Endurance 24:00\nCH1 25 CH2 27\nCH3 24 CHA 26', 'compex_sp8');
    expect(s.filter((x) => x.kind === 'channel').map((x) => x.value)).toEqual(['25', '27', '24', '26']);
  });
  it('tapis : valeur tronquée ignorée, les autres retenues', () => {
    const s = extractFromText('TIME SPEED DIST CAL\n25:30 6.0 2.45 14:\nINCLINE 3.5 % PULSE 112', 'tapis');
    expect(pick(s, 'duration')).toBe('25,5');
    expect(pick(s, 'fc_moy')).toBe('112');
    expect(pick(s, 'inclinaison')).toBe('3,5');
    expect(pick(s, 'vitesse_moy')).toBe('6');
    expect(pick(s, 'distance')).toBe('2,45');
    expect(pick(s, 'calories_affichees')).toBeUndefined(); // « 14: » : lecture douteuse, non proposée
  });
});
