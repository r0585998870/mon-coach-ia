# Guide d'installation — pas à pas

Durée : environ 20 minutes. Rien n'est payant, aucune carte bancaire n'est demandée.
Vous n'avez **rien à installer sur votre PC** : l'application est hébergée en ligne puis installée depuis le navigateur.

---

## Étape 1 — Créer la base de données (Supabase)

1. Allez sur **https://supabase.com**, puis cliquez sur **Start your project**. Créez un compte (avec GitHub ou un e-mail).
2. Cliquez sur **New project** :
   - Name : `mon-coach-ia`
   - Database Password : cliquez sur **Generate**, puis conservez-le dans un endroit sûr (il ne sera pas nécessaire à l'application).
   - Region : **Europe (Paris ou Frankfurt)**
   - Plan : **Free**
3. Attendez environ 2 minutes que le projet soit prêt.
4. Dans le menu de gauche, ouvrez **SQL Editor**, puis **New query**.
5. Ouvrez le fichier `supabase/migrations/0001_initial.sql`, copiez **tout** son contenu, collez-le, puis cliquez sur **Run**. Le message attendu est « Success. No rows returned ».
6. Menu **Project Settings → API** (ou **Connect**). Notez deux valeurs :
   - **Project URL**, par exemple `https://abcdxyz.supabase.co`
   - la clé **anon public** (ou **publishable**, qui commence par `sb_publishable_`)

   ⚠️ Ne copiez **jamais** la clé `service_role` ni la clé `secret`. L'application refuse d'ailleurs de les accepter.

## Étape 2 — Mettre l'application en ligne (GitHub Pages, gratuit)

1. Créez un compte sur **https://github.com** si vous n'en avez pas.
2. Créez un dépôt vide nommé `mon-coach-ia` (**New repository**), en **Public**. Le plan gratuit de GitHub Pages l'exige. C'est sans risque : le code ne contient ni vos données ni aucun secret, puisque vos séances restent dans Supabase, protégées par votre mot de passe.
3. Envoi du code : **je peux le faire pour vous** si vous connectez GitHub à Claude. Sinon, utilisez **Add file → Upload files** et glissez le contenu du dossier du projet, y compris le dossier `.github`.
4. Dans le dépôt : **Settings → Pages → Source : GitHub Actions**.
5. **Settings → Secrets and variables → Actions → onglet Variables → New repository variable**, à faire deux fois :
   - `VITE_SUPABASE_URL` = votre Project URL
   - `VITE_SUPABASE_ANON_KEY` = votre clé anon/publishable
6. Onglet **Actions** → « Tests et publication » → **Run workflow**. Après environ 2 minutes, l'adresse s'affiche : `https://VOTRE-NOM.github.io/mon-coach-ia/`
7. Retour dans Supabase : **Authentication → URL Configuration**
   - Site URL : `https://VOTRE-NOM.github.io/mon-coach-ia/`
   - Redirect URLs : ajoutez la même adresse.

## Étape 3 — Installer sur le téléphone Android

1. Ouvrez l'adresse dans **Chrome**.
2. Choisissez **Créer un compte**, saisissez votre e-mail et un mot de passe de 10 caractères minimum.
3. Ouvrez l'e-mail de confirmation, cliquez sur le lien, puis revenez vous connecter.
4. Menu ⋮ → **Ajouter à l'écran d'accueil** (ou **Installer l'application**). L'icône Mon Coach IA apparaît comme une vraie application.

## Étape 4 — Installer sur le PC Windows

1. Ouvrez la même adresse dans **Chrome** ou **Edge**.
2. Cliquez sur l'icône d'installation (écran avec une flèche) à droite de la barre d'adresse, puis sur **Installer**.
3. Connectez-vous avec **le même compte**. Vos séances du téléphone apparaissent.

---

## Vérifier que tout marche (critères de la phase 1)

1. Sur le téléphone, activez le **mode avion**, enregistrez une séance, fermez l'application puis rouvrez-la. La séance est là, avec la mention « en attente de synchro ».
2. Désactivez le mode avion et ouvrez l'application. Le badge en haut passe à **Synchronisé**.
3. PC éteint pendant tout ce temps : allumez-le et ouvrez l'application. La séance apparaît.
4. Modifiez-la sur le PC, puis ouvrez le téléphone : la modification y est.

## Phase 2 — Mise à jour du serveur (une seule fois, 2 minutes)

Pour que les photos et notes vocales passent d'un appareil à l'autre :

1. Ouvrez [supabase.com](https://supabase.com), connectez-vous, puis ouvrez le projet **mon-coach-ia**.
2. Menu de gauche : **SQL Editor**, puis **New query**.
3. Collez tout le contenu du fichier `supabase/migrations/0002_media.sql`, puis cliquez sur **Run**. Le message attendu est « Success. No rows returned ».
4. Dans l'application, sur chaque appareil : Réglages → **Synchroniser maintenant**.

Tant que ce n'est pas fait, rien n'est perdu : les photos restent sur l'appareil où elles ont été prises, et les séances se synchronisent normalement.

## Phase 2 — Utilisation

- **Photo de l'écran** : dans une séance, choisissez d'abord l'appareil, puis appuyez sur « 📷 Photo de l'écran ». Les chiffres lus apparaissent : décochez ou corrigez ce qui est faux, puis appuyez sur « Reprendre ».
- La première lecture télécharge le lecteur (environ 8 Mo, une seule fois). Ensuite, elle fonctionne même sans Internet.
- **Note vocale** : « 🎙️ Note vocale », puis « Arrêter ». La première fois, autorisez le micro.
- **Dictée** : « 🎤 Dicter » sous le commentaire écrit ce que vous dites. Elle demande Internet.

## Questions fréquentes

- **Je n'ai plus Internet** : tout continue de fonctionner, la synchronisation reprend toute seule.
- **« Conflit à résoudre »** : vous avez modifié le même élément sur les deux appareils sans réseau. Ouvrez la séance et choisissez la version à garder. Rien n'est perdu.
- **Mise à jour** : quand je publie une nouvelle version, un bandeau « Mettre à jour » apparaît dans l'application.
- **Sauvegarde** : Réglages → Exporter (JSON ou CSV). Faites-le de temps en temps.
- **Projet Supabase « paused »** : connectez-vous à supabase.com et cliquez sur **Restore**. Vos données sont conservées.
