import type { DeviceType } from './types';

export const DEVICES: { type: DeviceType; label: string; short: string; ems: boolean; icon: string }[] = [
  { type: 'compex_sp8', label: 'Compex SP 8.0', short: 'Compex', ems: true, icon: '⚡' },
  { type: 'emotion_ihome', label: 'E-Motion i-Home Fitness', short: 'E-Motion', ems: true, icon: '🦺' },
  { type: 'velo', label: "Vélo d'appartement", short: 'Vélo', ems: false, icon: '🚴' },
  { type: 'tapis', label: 'Tapis de marche/course', short: 'Tapis', ems: false, icon: '🏃' },
  { type: 'autre', label: 'Autre activité', short: 'Autre', ems: false, icon: '➕' }
];

export const deviceInfo = (t: DeviceType) => DEVICES.find((d) => d.type === t) ?? DEVICES[4];

/** Programmes suggérés (saisie libre toujours possible). */
export const PROGRAM_SUGGESTIONS: Record<DeviceType, string[]> = {
  compex_sp8: ['Endurance', 'Résistance', 'Force', 'Force explosive', 'Récupération active', 'Massage relaxant', 'Échauffement', 'Renforcement'],
  emotion_ihome: ['Renforcement', 'Endurance', 'Cardio', 'Récupération', 'Tonification'],
  velo: ['Endurance', 'Fractionné', 'Récupération', 'Côtes'],
  tapis: ['Marche', 'Marche inclinée', 'Course', 'Fractionné'],
  autre: []
};

export const OBJECTIVES = ['Reprise progressive', 'Renforcement', 'Endurance', 'Récupération', 'Perte de poids', 'Mobilité', 'Autre'];

export interface MetricTemplate {
  key: string;
  label: string;
  unit: string;
  step?: number;
  min?: number;
  max?: number;
}

/** Mesures proposées par appareil. Les canaux EMS sont gérés à part. */
export const METRIC_TEMPLATES: Record<DeviceType, MetricTemplate[]> = {
  compex_sp8: [],
  emotion_ihome: [],
  velo: [
    { key: 'distance', label: 'Distance', unit: 'km', step: 0.1, min: 0, max: 300 },
    { key: 'vitesse_moy', label: 'Vitesse moyenne', unit: 'km/h', step: 0.1, min: 0, max: 80 },
    { key: 'resistance', label: 'Résistance', unit: 'niveau', step: 1, min: 0, max: 100 },
    { key: 'cadence', label: 'Cadence', unit: 'tr/min', step: 1, min: 0, max: 250 },
    { key: 'calories_affichees', label: 'Calories affichées', unit: 'kcal', step: 1, min: 0, max: 5000 },
    { key: 'fc_moy', label: 'Fréquence cardiaque moy.', unit: 'bpm', step: 1, min: 30, max: 230 }
  ],
  tapis: [
    { key: 'distance', label: 'Distance', unit: 'km', step: 0.1, min: 0, max: 100 },
    { key: 'vitesse_moy', label: 'Vitesse moyenne', unit: 'km/h', step: 0.1, min: 0, max: 25 },
    { key: 'inclinaison', label: 'Inclinaison', unit: '%', step: 0.5, min: -5, max: 30 },
    { key: 'calories_affichees', label: 'Calories affichées', unit: 'kcal', step: 1, min: 0, max: 5000 },
    { key: 'fc_moy', label: 'Fréquence cardiaque moy.', unit: 'bpm', step: 1, min: 30, max: 230 }
  ],
  autre: []
};

export const METRIC_LABELS: Record<string, string> = {
  intensite: 'Intensité',
  distance: 'Distance',
  vitesse_moy: 'Vitesse moyenne',
  resistance: 'Résistance',
  cadence: 'Cadence',
  calories_affichees: 'Calories affichées',
  fc_moy: 'FC moyenne',
  inclinaison: 'Inclinaison'
};

export const MUSCLES: { code: string; label: string; side: 'avant' | 'arriere' }[] = [
  { code: 'pectoraux', label: 'Pectoraux', side: 'avant' },
  { code: 'abdominaux', label: 'Abdominaux', side: 'avant' },
  { code: 'obliques', label: 'Obliques', side: 'avant' },
  { code: 'biceps', label: 'Biceps', side: 'avant' },
  { code: 'avant_bras', label: 'Avant-bras', side: 'avant' },
  { code: 'deltoides', label: 'Épaules (deltoïdes)', side: 'avant' },
  { code: 'quadriceps', label: 'Quadriceps', side: 'avant' },
  { code: 'adducteurs', label: 'Adducteurs', side: 'avant' },
  { code: 'tibial', label: 'Jambier antérieur', side: 'avant' },
  { code: 'trapezes', label: 'Trapèzes', side: 'arriere' },
  { code: 'dorsaux', label: 'Dorsaux', side: 'arriere' },
  { code: 'lombaires', label: 'Lombaires', side: 'arriere' },
  { code: 'triceps', label: 'Triceps', side: 'arriere' },
  { code: 'fessiers', label: 'Fessiers', side: 'arriere' },
  { code: 'ischios', label: 'Ischio-jambiers', side: 'arriere' },
  { code: 'mollets', label: 'Mollets', side: 'arriere' }
];

export const muscleLabel = (code: string) => MUSCLES.find((m) => m.code === code)?.label ?? code;
