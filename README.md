# Mon Coach IA

Carnet d'entraînement personnel (Compex SP 8.0, E-Motion i-Home Fitness, vélo, tapis) qui fonctionne sur **Android** et **Windows**, **hors ligne**, avec synchronisation entre appareils **même quand le PC est éteint**.

> Version 0.2.0 — **Phases 1 et 2** (journal, synchronisation, photos et notes vocales). Toujours sans IA payante, sans coût.

## Ce qui fonctionne réellement

| Fonction | État |
|---|---|
| Application installable (PWA) sur Android et Windows | ✅ |
| Saisie d'une séance : appareil, date, durée, programme, objectif, intensités par canal/zone, mesures vélo/tapis, mesures libres, zones musculaires, ressenti (difficulté, douleur, fatigue), commentaire | ✅ |
| Question de récupération après la séance, et ajout ultérieur (« le lendemain ») | ✅ |
| Fonctionnement 100 % hors ligne (consultation, création, modification, suppression) | ✅ testé |
| Synchronisation via Supabase : envoi unique (sans doublon), reprise après coupure, curseur serveur | ✅ testé |
| Conflits : fusion automatique champ par champ, écran de choix si le même champ a été modifié des deux côtés | ✅ testé |
| Historique filtrable (appareil, zone, texte, dates), détail, historique des corrections | ✅ |
| Isolation des comptes (RLS) et tests d'accès croisé | ✅ testé |
| Questionnaire de sécurité EMS, alertes en cas de douleur ou de fatigue élevée | ✅ |
| Export JSON et CSV (Excel) | ✅ |
| Données de démonstration, marquées « Démo », supprimables d'un clic | ✅ |
| Mode local sans compte (avant la configuration du serveur) | ✅ |
| **Phase 2** : photo de l'écran de l'appareil (appareil photo ou image), jusqu'à 6 par séance, réduite à ≈ 300 Ko | ✅ testé |
| Lecture des chiffres de la photo **sur l'appareil** (Tesseract, gratuit, sans envoi de la photo), valeurs proposées puis **confirmées une à une** | ✅ testé |
| Valeurs reprises d'une photo marquées 📷 dans le détail (si elles n'ont pas été corrigées à la main) | ✅ testé |
| Notes vocales (3 min max), lecture dans le détail | ✅ testé |
| Dictée du commentaire et de la récupération (reconnaissance vocale du navigateur, nécessite Internet) | ✅ |
| Photos et notes vocales synchronisées entre appareils (stockage privé Supabase, sans doublon, suppression propagée) | ✅ testé |
| « Libérer l'espace » : retire de l'appareil les fichiers déjà sauvegardés | ✅ |

## Ce qui n'est pas encore fait (phases suivantes)

- **Phase 3** : carte musculaire interactive, planning, graphiques de progression.
- **Phase 4** : assistant IA OpenAI via un endpoint serveur, avec plafond de 5 €/mois appliqué côté serveur (dont : transcription des notes vocales et lecture IA des écrans difficiles, comme les afficheurs à segments). Les tables `ai_usage` et `profiles` sont déjà prêtes.
- **Phase 5** : restauration depuis un export, sauvegarde Google Drive facultative.

La synchronisation a lieu quand l'application est **ouverte** (à l'ouverture, au retour du réseau, toutes les 2 minutes). Elle n'a pas lieu en arrière-plan lorsque l'application est fermée : c'est une limite des PWA.

## Architecture

```
Téléphone / PC (PWA React + TypeScript)
  └─ IndexedDB (Dexie) : toutes les séances, utilisables hors ligne
        │  file d'attente : chaque modification porte un identifiant d'opération unique
        ▼
Supabase (gratuit) : PostgreSQL + Auth + RLS
  └─ fonctions push_session / pull_sessions (versionnées, idempotentes)
```

- `src/db/local.ts` : stockage local.
- `src/sync/engine.ts`, `src/sync/merge.ts` : synchronisation et fusion.
- `src/backend/supabase.ts` : seul fichier lié au fournisseur (interface `RemoteProvider` remplaçable).
- `supabase/migrations/0001_initial.sql` : schéma complet, RLS et fonctions.
- `tests/` : tests SQL/RLS (vrai PostgreSQL via PGlite), synchronisation multi-appareils et parcours navigateur.

Multi-utilisateurs : chaque donnée porte un `user_id` et est protégée par RLS. Ajouter un compte revient simplement à en créer un nouveau.

## Coûts

- Supabase, plan gratuit : 0 €, sans carte bancaire (500 Mo de base, 1 Go de fichiers). **Un projet gratuit est mis en pause après 7 jours sans activité.** En usage quotidien, cela n'arrive pas. Si c'est le cas, réactivez-le depuis le tableau de bord Supabase : les données locales restent intactes entre-temps.
- GitHub Pages pour l'hébergement : 0 €.
- OpenAI : **aucun appel dans cette version**.
- Photos et notes vocales : stockage Supabase gratuit (1 Go ≈ 3 000 photos). Le lecteur de chiffres (≈ 8 Mo) est téléchargé une seule fois, au premier usage, depuis l'application elle-même.

### Limites connues de la lecture des photos
- Les écrans au texte net (application E-Motion, écran couleur du Compex) sont bien lus. Les afficheurs LCD à segments de certains vélos et tapis le sont mal : la photo reste jointe et vous saisissez les valeurs. Une lecture par IA est prévue en phase 4.
- Rien n'est jamais repris sans votre confirmation : vérifiez chaque valeur avec l'écran.

## Commandes (développeur)

```bash
npm install
npm test               # 44 tests : SQL/RLS, fusion, synchronisation, médias, lecture des photos
npm run build          # application de production dans dist/
npm run preview        # aperçu local sur http://localhost:4173
npm run check-secrets  # vérifie qu'aucune clé secrète n'est présente
# Parcours navigateur (nécessite Python + Playwright) :
python3 tests/e2e/parcours.py
python3 tests/e2e/phase2.py   # photo → lecture → confirmation, note vocale, hors ligne
```

Le pas-à-pas d'installation est dans **[docs/GUIDE-INSTALLATION.md](docs/GUIDE-INSTALLATION.md)**.
