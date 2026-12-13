/**
 * Précautions générales. L'application ne pose aucun diagnostic :
 * elle signale simplement quand demander l'avis d'un professionnel de santé.
 */

export interface HealthAnswers {
  [questionId: string]: 'oui' | 'non' | 'nsp';
}

export const EMS_QUESTIONS: { id: string; text: string }[] = [
  { id: 'implant', text: 'Portez-vous un stimulateur cardiaque, un défibrillateur ou un autre implant électronique ?' },
  { id: 'coeur', text: 'Avez-vous un trouble cardiaque ou du rythme cardiaque connu ?' },
  { id: 'epilepsie', text: "Avez-vous déjà fait des crises d'épilepsie ?" },
  { id: 'grossesse', text: 'Êtes-vous enceinte (ou possiblement) ?' },
  { id: 'thrombose', text: 'Avez-vous des antécédents de phlébite, thrombose ou embolie ?' },
  { id: 'cancer', text: 'Êtes-vous suivi(e) pour un cancer ou un traitement en cours ?' },
  { id: 'blessure', text: 'Avez-vous une blessure, une opération récente, une hernie ou une zone de peau lésée ?' },
  { id: 'diabete', text: 'Avez-vous un diabète ou des troubles de la sensibilité ?' },
  { id: 'suivi', text: 'Votre reprise sportive est-elle encadrée par un médecin ou un kinésithérapeute ?' }
];

/** Questions dont un « oui » ou « je ne sais pas » justifie un avis médical avant l'électrostimulation. */
const RISK_IDS = ['implant', 'coeur', 'epilepsie', 'grossesse', 'thrombose', 'cancer', 'blessure', 'diabete'];

export function needsMedicalAdvice(a: HealthAnswers): string[] {
  return EMS_QUESTIONS.filter((q) => RISK_IDS.includes(q.id) && (a[q.id] === 'oui' || a[q.id] === 'nsp')).map((q) => q.text);
}

export const GENERAL_DISCLAIMER =
  "Mon Coach IA est un carnet d'entraînement, pas un dispositif médical. Il ne remplace ni votre médecin, ni votre kinésithérapeute, ni la notice de vos appareils. Vous restez seul juge de chaque séance.";

export const EMS_INTENSITY_NOTE =
  "L'intensité affichée par un appareil d'électrostimulation reflète le courant envoyé et votre tolérance, pas la force réelle de vos muscles. Elle n'est comparable qu'à programme, appareil et placement d'électrodes identiques.";

export function painWarning(pain: number | null | undefined): string | null {
  if (pain == null) return null;
  if (pain >= 7)
    return "Douleur élevée : arrêtez l'effort. Si la douleur est inhabituelle, persiste ou s'accompagne d'un gonflement, d'une gêne thoracique ou d'un malaise, consultez un médecin (urgence : 15 ou 112).";
  if (pain >= 4) return "Douleur notable : prévoyez du repos sur cette zone et parlez-en à votre kiné ou médecin si elle persiste.";
  return null;
}

export function fatigueWarning(fatigue: number | null | undefined): string | null {
  if (fatigue != null && fatigue >= 8) return 'Fatigue très élevée : une journée de repos est conseillée avant la prochaine séance intense.';
  return null;
}
