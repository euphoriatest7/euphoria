# EuphorIA — site et espace client

Site de **www.euphor-ia.be** : la vitrine d'EuphorIA (agents IA pour agences immobilières) et l'**espace client** où chaque agence utilise ses agents (réseaux sociaux, e-mail, rendez-vous).

Le site est **100 % statique** (HTML, CSS, JavaScript, sans framework ni étape de compilation). Il est servi par GitHub Pages depuis la branche `main`.

---

## 1. Vue d'ensemble

```
Navigateur (ce dépôt)
   │
   ├── Firebase Authentication ── connexion Google / Microsoft + double authentification
   ├── Firestore ──────────────── comptes, droits, demandes, historique, réglages
   ├── n8n (webhooks) ─────────── le travail des agents (textes, images, vidéos, publication)
   ├── Google Apps Script ─────── e-mails (nouvelle demande, message, invitation d'un collègue)
   ├── Zernio ─────────────────── connexion et publication Instagram / Facebook
   └── Google Drive ──────────── dépôt des vidéos volumineuses (zone ouverte par n8n)
```

- **Le site pose les questions** à l'agence (type de publication, photo, format…), puis envoie la demande complète à n8n.
- **n8n fait le travail** : il génère le contenu, le renvoie pour validation, puis publie via Zernio.
- **Firestore garde les droits** : chaque compte dit quels agents l'agence a dans son contrat. Les règles Firestore font la sécurité, pas le code du site.

---

## 2. Pages

| Page | Rôle |
|---|---|
| `index.html` | Page d'accueil publique (vitrine, FAQ, formulaire de contact) |
| `demo.html` | Démo publique de l'agent de prise de rendez-vous |
| `connexion.html` | Connexion Google / Microsoft, puis code de double authentification |
| `espace.html` | Accueil de l'espace client : les agents du contrat |
| `agent.html?agent=<clé>` | Page d'un agent ; l'agent réseaux sociaux y a son chat |
| `statistiques.html` | Publications et temps gagné de l'agence |
| `documents.html` | Documents ajoutés par EuphorIA (devis, contrat, factures…) |
| `demandes.html` | Demandes de l'agence et discussion avec EuphorIA |
| `informations.html` | Fiche de l'agence, remplie par le compte principal |
| `admin.html` | Administration : agences, accès, contrats, demandes |
| `publications.html` | Admin : toutes les publications des agences |
| `mentions-legales.html`, `confidentialite.html`, `cookies.html`, `conditions-generales.html` | Pages légales (voir § 6) |

## 3. Fichiers JavaScript (`js/`)

Tous les fichiers sont des **modules ES** (`import` / `export`).

| Fichier | Rôle |
|---|---|
| `firebase-config.js` | Configuration Firebase, fournisseurs de connexion, adresse de l'Apps Script |
| `auth.js` | Connexion, lecture des comptes et des droits, mode aperçu, vue « en tant que » |
| `connexion.js` | Page de connexion et double authentification |
| `agents-config.js` | Catalogue des agents, webhooks n8n, temps gagné, réponses de la simulation |
| `agent.js` | Chat de l'agent : envoi à n8n, pièces jointes, dépôt vidéo, validation, relance |
| `questions.js` | Questions posées par le site pour chaque type de publication |
| `assistant.js`, `assistant-simule.js`, `voix.js` | Assistant vocal (micro, voix) et sa version simulée |
| `reseaux.js` | Connexion des comptes Instagram / Facebook via Zernio |
| `espace.js`, `page.js` | Démarrage de l'espace client et des pages communes |
| `services.js` | Lecture et écriture Firestore (documents, demandes, réglages, statistiques) |
| `demandes.js`, `discussion.js`, `cloche.js` | Demandes, discussion en direct, notifications admin |
| `admin.js`, `disposition.js`, `publications.js` | Administration |
| `statistiques.js`, `documents.js`, `informations.js` | Pages de l'espace client |
| `traces.js` | Dernières actions de l'agence (aide au dépannage) |
| `main.js`, `demo.js`, `legal.js` | Accueil, démo, pages légales |

Chaque fichier commence par un commentaire qui explique ce qu'il fait : lisez-le en premier.

---

## 4. Travailler en local

Les modules ES ne se chargent pas en `file://`. Lancez un petit serveur dans le dossier du site :

```bash
python -m http.server 8000
```

puis ouvrez http://localhost:8000.

### Mode aperçu (données fictives)

En **local uniquement**, ajoutez `?apercu` à l'adresse pour voir les pages sans compte ni Firebase :

- `connexion.html?apercu`
- `espace.html?apercu=agence`, `espace.html?apercu=admin`
- `admin.html?apercu=admin`

Sur le site en ligne, `?apercu` est ignoré.

### Mode simulation des agents

Si un agent n'a pas de webhook n8n (`webhookUrl` vide dans `agents-config.js`, ou rien dans l'admin pour l'agence), son chat répond avec des données fictives. Aucun appel n'est fait. C'est utile pour tester l'interface sans consommer de crédits IA.

### Vue « en tant que » (admin)

Un admin peut voir l'espace d'une agence avec `espace.html?vue=<email du compte>` (lecture seule). Sur `admin.html`, ce paramètre est ignoré. Si l'e-mail ne correspond à aucun compte, on revient à l'admin.

---

## 5. Branches et mise en ligne

| Branche | Rôle |
|---|---|
| `v3` | Branche de travail |
| `main` | **Production** : GitHub Pages publie `main` sur www.euphor-ia.be (`CNAME`) |

Procédure :

1. Travailler et tester sur `v3`.
2. Commit, puis `git push origin v3`.
3. `git switch main && git merge --no-ff v3 && git push origin main`.
4. Après 1 à 2 minutes, vérifier le site en ligne. Ajoutez `?x=123` à l'adresse d'un fichier pour contourner le cache.

`git diff --stat main v3` doit être vide après la fusion.

---

## 6. Points d'attention

- **Pages légales masquées.** Les 4 pages légales sont en ligne, mais aucun lien n'y mène et elles sont en `noindex`, en attendant leur validation. Avant chaque mise en ligne, un script (`masquer-legal.py`, hors dépôt) retire ces liens. Une fois les pages validées, il suffit de ne plus lancer le script.
- **Aucun secret dans ce dépôt, qui est public.** Les valeurs de `firebase-config.js` ne sont pas secrètes : elles identifient le projet. Les clés d'API (OpenAI, Zernio, Google…) vivent dans les **identifiants n8n** et dans les **propriétés du script** Apps Script, jamais dans le code.
- **Ce qui n'est pas dans ce dépôt** (à se faire transmettre par EuphorIA) :
  - les workflows **n8n** (fichiers JSON à importer dans n8n) ;
  - les **règles Firestore** (Console Firebase → Firestore → Règles) ;
  - le **Google Apps Script** (e-mails).
- **n8n.**
  - Chaque modification d'un workflow JSON doit être **réimportée** dans n8n.
  - Gardez le même chemin de webhook, sinon le site n'arrive plus à joindre l'agent.
  - Les nœuds Google Drive peuvent atteindre la limite « Requests per minute » de Google. Activez « Retry On Fail » sur ces nœuds si l'erreur revient.
- **Apps Script.** Après chaque modification : Déployer → Gérer les déploiements → ✏️ → « Nouvelle version ». L'adresse `/exec` ne change pas.
- **Contrats.** Les agents accessibles à une agence se règlent dans `admin.html`, et sont enregistrés dans `comptes/{email}.agents` (Firestore).

---

## 7. Ajouter un type de publication à l'agent réseaux sociaux

1. `questions.js` : ajouter les questions du parcours.
2. `agents-config.js` : ajouter la réponse simulée, et le temps gagné dans `TEMPS_GAGNE`.
3. n8n : ajouter la branche correspondante dans le switch `Parcours`.
4. Tester d'abord en simulation, puis avec le vrai webhook.
