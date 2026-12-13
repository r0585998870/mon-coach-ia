# Mon Coach IA

Carnet d'entraînement personnel (Compex SP 8.0, E-Motion i-Home Fitness, vélo, tapis) qui fonctionne sur **Android** et **Windows**, **hors ligne**, avec synchronisation entre appareils **même quand le PC est éteint**.

> Version 0.1.0 — **Phase 1** (cœur de l'application, sans IA, sans coût).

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

## Ce qui n'est pas encore fait (phases suivantes)

- **Phase 2** : photos de l'écran des appareils, notes vocales, extraction assistée avec confirmation.
- **Phase 3** : carte musculaire interactive, planning, graphiques de progression.
- **Phase 4** : assistant IA OpenAI via un endpoint serveur, avec plafond de 5 €/mois appliqué côté serveur. Les tables `ai_usage` et `profiles` sont déjà prêtes.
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

## Commandes (développeur)

```bash
npm install
npm test               # 27 tests : SQL/RLS, fusion, synchronisation multi-appareils
npm run build          # application de production dans dist/
npm run preview        # aperçu local sur http://localhost:4173
npm run check-secrets  # vérifie qu'aucune clé secrète n'est présente
# Parcours navigateur (nécessite Python + Playwright) :
python3 tests/e2e/parcours.py
```

Le pas-à-pas d'installation est dans **[docs/GUIDE-INSTALLATION.md](docs/GUIDE-INSTALLATION.md)**.
