<div align="center">

<img src="../brand/app-icon.svg" alt="Logo Tasker" width="96" />

# Tasker

Un gestionnaire de projets auto-hébergé avec tâches, jalons, versions, cahier de conception et notes.<br />
Il dispose d'applications web, bureau et Android native qui continuent de fonctionner sans connexion.<br />
Vous travaillez seul ? L'application bureau fonctionnera aussi sans serveur, dès la prochaine version.

[![Dernière version](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Licence : MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Téléchargement :** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#héberger-votre-serveur)

[Tous les téléchargements](#téléchargement) · [Héberger votre serveur](#héberger-votre-serveur) · [Fonctionnalités](#fonctionnalités) · [Agents IA](#agents-ia) · [Captures d'écran](#captures-décran) · [Développement](#développement)

**Langues :** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · Français · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Film de lancement de Tasker : d'un chat de stream à l'application terminée" width="288" />

</div>

Sauvegardez vos données avant toute mise à jour.

![Le plan d'un projet : une version, son jalon et ses tâches](../screenshots/web-plan.png)

Le serveur se compose de deux conteneurs avec deux fichiers SQLite et tourne sur un Raspberry Pi. Le client web est en React, le serveur en Node avec Hono, l'édition en direct en Rust, l'application bureau en Electron et l'application Android en Kotlin avec Compose.

## Démarrage rapide

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Ouvrez `http://localhost:3000` et créez le premier compte ; il devient administrateur. Pour une autre machine, des images prêtes à l'emploi et le TLS, consultez [Héberger votre serveur](#héberger-votre-serveur).

## Fonctionnalités

### Planification

- Jalons et tâches imbriqués aussi profondément que vous le souhaitez, avec statut, priorité, étiquettes et marques
- Versions avec canaux à cocher et journal des modifications généré à partir des tâches terminées
- Plan en liste ou en cartes, arbre de compétences et chronologie qui prévoit les dates selon votre rythme
- Dépendances entre tâches, jalons et versions, affichées sous forme de graphe
- Recherche (`/` ou Ctrl+K), annulation, et une corbeille pour restaurer ou vider en un clic

### Rédaction

- Un cahier de conception à côté des tâches : sections numérotées, piliers, glossaire, questions ouvertes, décisions et catalogues ; export en PDF ou Markdown
- Pages de notes imbriquées avec liens vers les tâches (`$142`) ; une page s'ouvre à côté du plan, une tâche à côté de la page
- Markdown avec listes de contrôle, images, fichiers et dessins Excalidraw
- Diagrammes écrits en texte (Mermaid) : organigrammes, architecture, séquences, bases de données et plus, dans un onglet dédié avec dossiers ; les agents IA peuvent aussi les rédiger
- Les adresses deviennent des liens, avec un aperçu de la page cible

### Collaboration

- Partagez des projets (en choisissant quels sous-projets un lien ou une personne ajoutée peut voir) ou des pages individuelles, puis rendez-les à nouveau privés ; jusqu'à 200 personnes peuvent écrire sur une même page simultanément
- Les modifications apparaissent sur chaque appareil ouvert sans recharger la page
- Connexion par e-mail et mot de passe, Google, GitHub ou Microsoft, avec possibilité de les lier à un même compte

### Chiffrement et sauvegardes

- Projets chiffrés : textes, images et fichiers sont stockés scellés. Tout y fonctionne sauf « Ask AI »
- Sauvegardes planifiées de tout le serveur, avec notification en cas d'échec ([docs/BACKUP.md](../BACKUP.md))
- Un projet dans votre propre dépôt GitHub, privé ou public, lisible ou chiffré, et restauration depuis celui-ci ([docs/GITHUB.md](../GITHUB.md))

## Agents IA

Tasker dispose d'un point de terminaison MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode et d'autres interagissent avec les projets, pages, tâches, versions, le cahier de conception et les fichiers, et un guide explique comment importer tout un dossier. La commande prête à l'emploi pour chaque agent se trouve dans **Paramètres, Agents IA**.

Le [plugin d'agent Tasker](../../agent-plugin/README.md) ajoute un hook de démarrage de session. Il fournit à l'agent les règles pour écrire plans, tâches, décisions et documents dans Tasker. Dans Claude Code :

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompts pour démarrer

Connectez d'abord le point de terminaison MCP. Ouvrez ensuite votre agent dans le dépôt et collez l'un de ces prompts. Les deux ont été testés avec Claude Sonnet sur un petit dépôt d'exemple, sans le plugin.

**Configurer un projet**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Transférer un projet existant dans Tasker**

L'agent présente d'abord son plan. Répondez « yes » ou indiquez ce qu'il faut modifier.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

L'éditeur propose également « Ask AI » avec le service choisi par votre administrateur, le [plugin Godot](https://github.com/tomate-salat/godot-tasker) de l'auteur original, ainsi qu'un import depuis l'export CSV de Codecks.

## Captures d'écran

Toutes les données affichées sont fictives (`pnpm demo`).

**Web et bureau**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Vue d'ensemble : travaux en cours à côté des dernières pages" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Thème clair : le plan avec une page à côté" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Arbre de compétences" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Chronologie avec prévision" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Cahier de conception : sections par maturité" />
  <img src="../screenshots/web-note.png" width="49%" alt="Une page de notes avec liste de contrôle et tableau" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android : vue d'ensemble" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android : plan" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android : chronologie" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android : cahier de conception" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android : projets" />
</p>

## Téléchargement

| Plateforme | Téléchargement | Prérequis |
| --- | --- | --- |
| Windows | [Installateur (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 ou plus récent, 64 bits |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 ou plus récent |
| Serveur | [Images Docker](#héberger-votre-serveur) | amd64 ou arm64 |

Les versions précédentes et notes de version se trouvent sous [Releases](https://github.com/aiyu-ayaan/tasker/releases). L'application Android demande l'adresse de votre serveur au premier démarrage.

### Avec ou sans serveur

À partir de la version suivant la 0.0.1-alpha.5, l'application bureau demande au premier démarrage comment vous souhaitez l'utiliser. Jusqu'à cette version, un serveur est requis.

| | Sur cet ordinateur | Avec un serveur |
| --- | --- | --- |
| Pour | Une personne, sans compte | Plusieurs personnes |
| Vos données | Dans un dossier sur cet ordinateur | Sur le serveur |
| Tâches, plan, pages, diagrammes, cahier de conception | Oui | Oui |
| IA, synchronisation GitHub, agents via MCP | Oui, configurés dans les Paramètres | Oui, IA et GitHub configurés par l'administrateur |
| Partage, écriture collaborative, web et Android | Non | Oui |
| Sauvegardes automatiques | Non : fermez Tasker et copiez son dossier (menu Serveur, « Ouvrir le dossier de données de cet ordinateur ») | Oui |

Vous pouvez modifier ce choix plus tard dans le menu Serveur. Les projets ne sont pas transférés automatiquement d'un mode à l'autre.

### Mises à jour

Les applications recherchent de nouvelles versions au démarrage et les installent après votre confirmation (l'AppImage, l'installateur Windows et l'APK). Désactivez cette option, ou choisissez le canal alpha, beta ou stable, dans les Paramètres. L'application web indique uniquement que le serveur dispose d'une version plus récente.

### Linux bureau (x86_64)

Installer ou mettre à jour, sans droits root :

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Le script prend la version stable la plus récente, sinon beta, sinon alpha.

```bash
# ... | sh -s -- --channel alpha    chaque build
# ... | sh -s -- --check            afficher la version installée et la plus récente
# ... | sh -s -- --uninstall        supprimer l'application ; les réglages sont conservés
```

Si le démarrage est lent, installez `fuse3`.

### Windows

Téléchargez l'[installateur](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) et lancez-le.

### Android (8.0 ou plus récent)

Téléchargez l'[APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) et autorisez son installation. Ce qui reste à tester est listé dans l'[issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Héberger votre serveur

Le serveur est fourni sous forme de deux images, pour amd64 et arm64 (un Raspberry Pi fonctionne) :
`ghcr.io/aiyu-ayaan/tasker` et `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Définissez `LIVE_SECRET` (`openssl rand -hex 32`) dans `.env`. Pour utiliser les images publiées, ajoutez `docker-compose.override.yml` :

```yaml
services:
  tasker:
    image: ghcr.io/aiyu-ayaan/tasker:latest
    pull_policy: always
  live:
    image: ghcr.io/aiyu-ayaan/tasker-live:latest
    pull_policy: always
```

```bash
docker compose up -d            # sans le fichier override : docker compose up -d --build
```

Ouvrez `http://<host>:3000` et créez le premier compte : il devient administrateur. Faites-le juste après le démarrage, car jusque-là toute personne qui accède au serveur peut le créer.

| Variable dans `.env` | Défaut | Rôle |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | L'application, le seul port nécessaire aux utilisateurs |
| `LIVE_PORT` | 3001 | Le serveur d'édition en direct, accessible uniquement depuis cette machine |
| `TASKER_INSECURE_COOKIE` | 0 | `1` autorise la connexion en http non chiffré |
| `BACKUP_KEY` | aucun | Chiffre les sauvegardes. Sans elle, aucune sauvegarde n'est créée. Conservez-la en lieu sûr |
| `SERVER_KEY` | générée par le serveur | Scelle les clés des projets chiffrés et des fournisseurs d'IA dans la base de données |

<details>
<summary><b>Sauvegardes, chiffrement, IA, proxy inverse et exécution sans Docker</b></summary>

**Sauvegardes** sous `/admin`, Sauvegardes : une archive zip chiffrée de tout, selon un calendrier, vers un dossier, S3, WebDAV ou Google Drive, avec notification sur Telegram, ntfy, Gotify, Discord, Slack ou un webhook. Nécessite `BACKUP_KEY`. Configuration, restauration et migration vers un autre serveur : [docs/BACKUP.md](../BACKUP.md). Chacun peut aussi conserver des projets individuels dans son propre dépôt GitHub, lisible ou chiffré : [docs/GITHUB.md](../GITHUB.md). Ni Postgres ni Redis ne sont nécessaires.

Les projets chiffrés s'ouvrent sur chaque appareil où l'utilisateur se connecte, car le serveur conserve leurs clés. Il les scelle avec `SERVER_KEY`, ou avec le fichier `server.key` à côté de la base de données. Quiconque ne possède que la base de données ne peut rien lire ; quiconque possède les deux, ou gère le serveur, le peut. Si cette clé est perdue, les projets chiffrés ne peuvent plus être ouverts. Les sauvegardes du panneau d'administration la contiennent, chiffrée avec `BACKUP_KEY`.

**L'IA** est désactivée tant qu'un administrateur ne la configure pas sous `/admin` : choisissez l'un des quelque 290 services (OpenAI, Anthropic, Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama et autres, ou toute adresse parlant le protocole OpenAI), saisissez une clé, choisissez un modèle dans la liste avec les tarifs et fixez le nombre de requêtes par jour. Avec plusieurs services, le suivant prend le relais lorsqu'un service échoue. Ce n'est qu'alors que « Ask AI » apparaît dans l'éditeur. Le texte sur lequel porte la question et le titre de sa page sont envoyés à ce service ; les textes des projets chiffrés ne le sont jamais. La même page indique le nombre de jetons consommés par chaque personne.

**Accès depuis n'importe où** via un proxy inverse avec TLS (Caddy, nginx, Cloudflare Tunnel). Il doit transmettre les WebSockets pour `/live` ; nginx nécessite les en-têtes `Upgrade` et `Connection`. Sans serveur d'édition en direct, ne mettez pas `/api/events` en tampon.

Les cookies de connexion exigent https (localhost est exempté). Avec `TASKER_INSECURE_COOKIE=1`, mots de passe et sessions circulent en clair ; ne l'utilisez que sur un réseau de confiance.

**Sans Docker :** `pnpm build`, puis `pnpm start` avec `NODE_ENV=production` et `DATABASE_PATH` sur un disque persistant. Pour l'écriture collaborative, lancez également le programme dans `live/` avec le même `LIVE_SECRET`, et pointez Tasker vers lui avec `LIVE_URL` (par défaut `http://127.0.0.1:3001`). Les images sont stockées à côté de la base de données, ou sur un stockage compatible S3 via les variables `AWS_*`.

</details>

## Architecture générale

![Les applications web, bureau et Android ainsi que les outils communiquent avec le serveur Tasker, qui conserve ses données dans SQLite et un dossier ou S3, transmet l'édition en direct à un serveur Rust et ne contacte d'autres services que si vous les configurez](../architecture.svg)

- **Une seule adresse.** Les applications et outils ne parlent qu'au serveur Tasker. Il transmet l'édition en direct au serveur Rust, que les navigateurs ne contactent jamais directement.
- **Léger à héberger.** Deux conteneurs et deux fichiers SQLite. Tout ce qui figure dans le cadre en pointillés est facultatif.

## Ce qui tourne en arrière-plan

Personne n'a besoin de démarrer ou de surveiller tout cela. Tout démarre avec le serveur ou l'application et reprend après un redémarrage ou une perte de connexion, sauf mention contraire.

![Quatre lignes : la file d'attente dans les applications du clic jusqu'au serveur et retour, les sauvegardes planifiées vers chaque destination, les projets modifiés attendant leur tour vers GitHub, et les minuteurs du serveur](../background.svg)

<details>
<summary><b>File d'attente, sauvegardes, GitHub et minuteurs en détail</b></summary>

### La file d'attente dans les applications

Vos actions s'affichent immédiatement à l'écran ; l'application les envoie depuis une file d'attente, l'une après l'autre, dans l'ordre où vous les avez effectuées. Sur le web et le bureau, cela couvre la création, l'édition, le déplacement, le tri, le regroupement, l'archivage, la suppression et l'annulation. Android fonctionne de même.

| Ce qui se passe | Ce que fait l'application |
| --- | --- |
| Le serveur l'accepte | Rien de plus à voir. Une fois la file vide, l'application charge l'état actuel une fois |
| Pas de connexion, ou le serveur démarre | Elle l'indique, conserve la requête et réessaie après 2 secondes, puis 4, 8 et ainsi de suite jusqu'à une minute ; immédiatement dès que la connexion revient |
| Le serveur la refuse | L'élément revient à son état précédent, avec un message explicatif |
| La réponse se perd en chemin | L'application redemande avec la même clé, et le serveur répond sans exécuter l'action deux fois |
| Quelqu'un a modifié autre chose sur la même tâche | Les deux modifications sont conservées. Dans les textes et étiquettes, elles sont fusionnées |
| Quelqu'un a modifié la même chose | Sa version est conservée, et un message vous en informe |
| Vous cliquez sur Annuler avant l'envoi | L'action est retirée de la file ; le serveur n'en entend jamais parler |
| Vous cliquez sur Annuler après coup | Le retour en arrière passe également par la file d'attente |

Hors file d'attente : les images et leurs dossiers, les dessins, la duplication, la conversion et la restauration depuis l'archive. Ces actions attendent que la file soit vide et nécessitent une connexion.

La file d'attente et une copie de vos données sont conservées sur l'appareil : l'application s'ouvre sans connexion, et ce qui attend encore survit à sa fermeture. Dans un navigateur en http non chiffré, les projets chiffrés sont exclus de cette copie.

### Sauvegardes du serveur

Le serveur vérifie le calendrier toutes les 30 secondes. Une seule sauvegarde ou restauration s'exécute à la fois. Si le serveur était éteint à l'heure prévue, il effectue une sauvegarde dès son redémarrage. Chaque destination ajoutée reçoit une copie, les anciennes sont supprimées selon le nombre choisi et vos canaux reçoivent un message. Plus d'informations dans [docs/BACKUP.md](../BACKUP.md).

### Projets sur GitHub

Seul le serveur envoie vers GitHub, jamais les applications, afin que deux appareils ne créent pas le même commit en double. Il vérifie chaque minute ce qui est dû et envoie un projet à la fois.

- **Quand :** toutes les heures, toutes les 6 heures ou par jour, après 10, 25 ou 100 modifications, ou uniquement lorsque vous cliquez sur Synchroniser maintenant.
- **Jamais trop souvent :** un projet part automatiquement au plus toutes les 15 minutes, avec le bouton au plus toutes les 2 minutes, et chaque personne écrit au plus 300 éléments par heure. Cela évite que GitHub ne vous considère comme un spammeur.
- **Après une erreur :** il attend 15 minutes, puis 30, puis une heure, jusqu'à un jour.

Plus d'informations dans [docs/GITHUB.md](../GITHUB.md).

### Minuteurs en direct sur le serveur

| Quoi | Fréquence |
| --- | --- |
| La frappe est envoyée à tous les participants du même texte | regroupée sur 50 ms |
| Curseurs des autres | regroupés sur 100 ms |
| Un texte en cours de rédaction est enregistré dans la base principale | 2 secondes après la dernière touche, au plus tard après 10 |
| Signal de vie sur les connexions ouvertes | toutes les 25 secondes |
| Les connexions des personnes déconnectées sont fermées | toutes les 15 secondes |
| Les images sont synchronisées avec leur dossier ou S3 | peu après une modification, et toutes les 5 minutes en cas d'échec |
| Calendrier des sauvegardes | toutes les 30 secondes |
| GitHub : vérifications dues | chaque minute |

Pour surveiller un serveur depuis l'extérieur, interrogez `/api/health` sur Tasker ; le serveur d'édition en direct répond sur `/health`, uniquement depuis la même machine.

</details>

## Compte et sécurité

<details>
<summary><b>Inscription, rôles, mots de passe et verrouillage</b></summary>

- Toute personne pouvant atteindre le serveur peut créer un compte, jusqu'à ce que l'administrateur ferme les inscriptions sous `/admin`.
- Chacun ne voit que ses propres projets et ceux qui lui sont partagés. L'administrateur voit en plus la liste des personnes et les paramètres d'images.
- Les mots de passe sont stockés sous forme de hachages Argon2id, les sessions comme cookies HttpOnly (90 jours avec « Rester connecté »).
- Le rôle le plus élevé applicable l'emporte : lecture, édition (modifier, ajouter et mettre à la corbeille le contenu) ou propriétaire (partager, mettre le projet à la corbeille, supprimer définitivement). Les pages héritent des droits de leur projet et des pages parentes.
- Les personnes sans compte peuvent au plus modifier le texte d'une page partagée, jamais les tâches.
- Google, GitHub ou Microsoft peuvent être associés à un compte existant, même avec un autre e-mail : lors de la première connexion avec son mot de passe, ou plus tard dans les paramètres. Deux comptes ne sont jamais fusionnés simplement parce que l'e-mail est identique.
- Un jeton d'accès n'a jamais plus de droits que la personne qui l'a créé, et démarre sans aucun droit : ce qu'un agent IA peut lire, créer, modifier ou supprimer se règle par projet sous Paramètres, Agents IA. Les agents peuvent y demander l'accès.
- Les données d'utilisation et retours sont désactivés. Avec votre propre serveur [Dwell](https://github.com/aiyu-ayaan/Dwell), vous pouvez les activer sous `/admin`. Chaque personne est sollicitée au préalable et peut désactiver les données d'utilisation dans les paramètres, pour tous ses appareils à la fois. Les titres, textes, noms et e-mails ne sont jamais envoyés, et rien n'est compté pour les projets chiffrés.
- La connexion se verrouille 15 minutes après 10 tentatives infructueuses. Une même adresse peut créer 5 comptes par heure.
- Mot de passe oublié : l'administrateur crée un lien à usage unique sous `/admin`. Pour le mot de passe de l'administrateur lui-même, `docker compose exec tasker node dist/server/index.js reset-password` affiche ce lien.
- **Migration depuis la version mono-compte :** votre compte devient administrateur et conserve tous ses projets. Sauvegardez d'abord la base de données ; l'ancienne version ne pourra plus l'ouvrir ensuite.

</details>

## Développement

Nécessite Node 22+, pnpm (`corepack enable`) et, pour l'édition en direct, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # ouvrir http://localhost:5173
```

`pnpm demo` démarre avec des données d'exemple (cinq projets, environ 5 000 tâches) dans sa propre base de données. Connectez-vous avec `demo@example.com` / `demo-password-1234`. Sans cargo, lancez le serveur d'édition en direct dans Docker avec `pnpm dev:live`.

| Commande | Utilité |
| --- | --- |
| `pnpm check` | Vérification des types |
| `pnpm test` | Tests ; ceux du serveur d'édition en direct nécessitent `cargo build` dans `live/`, sinon ils sont ignorés |
| `pnpm loadtest` | 200 personnes sur une même page ; nécessite `cargo build --release` dans `live/` |
| `pnpm build` / `pnpm start` | Compilation et exécution en production |
| `pnpm desktop` / `pnpm desktop:dist` | Lancer / empaqueter l'application bureau |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Créer / appliquer les migrations |

L'application Android se trouve dans `android/` ; voir [android/README.md](../../android/README.md). La création des versions est détaillée dans [docs/RELEASE.md](../RELEASE.md).

**Traduction :** tout le texte web se trouve dans [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 langues dans `src/shared/i18n/` et `android/`) ; changez de langue dans **Paramètres, Langue**.

## Contribuer

Les rapports de bogues et idées sont les bienvenus sous forme d'[issues](https://github.com/aiyu-ayaan/tasker/issues). La feuille de route est publique sur le [tableau de développement](https://github.com/users/aiyu-ayaan/projects/4). Les modifications passent par une pull request ; exécutez d'abord `pnpm check` et `pnpm test`.

## Basé sur le Tasker de tomate_salat

Tasker a été créé par [**tomate_salat**](https://github.com/tomate-salat). L'idée et le cœur de l'application viennent de là : le plan avec versions et jalons, l'arbre de compétences, la chronologie avec prévision, le graphe de dépendances, le cahier de conception, les dessins, le point de terminaison MCP et le [plugin Godot](https://github.com/tomate-salat/godot-tasker). Ce projet a été conçu comme un outil ciblé et réfléchi pour un développeur solo et partagé sous licence MIT, ce qui a rendu ce fork possible. Merci. Si ce que vous voyez ici vous plaît, allez découvrir son travail.

<details>
<summary><b>Ce que ce fork a ajouté</b></summary>

Ce fork reprend cet outil individuel pour l'ouvrir à plusieurs personnes et à davantage d'appareils.

| | L'original | Ce fork |
| --- | --- | --- |
| Utilisateurs | Un seul compte, volontairement | Des comptes pour plusieurs personnes, chacun avec ses propres projets |
| Partage | Aucun | Un projet ou une page, avec des personnes, tous les comptes ou toute personne ayant le lien ; lecture ou édition |
| Langue | Allemand | Anglais, avec tout le texte de l'interface web dans un seul fichier |
| Clients | Web | Web, bureau (Linux, Windows) et une application Android native pour téléphones et tablettes |
| Notes | Descriptions de tâches et cahier de conception | Également des pages imbriquées avec menu `/`, colonnes, encarts, équations et plus |
| Écriture collaborative | Onglets et appareils synchronisés | Plusieurs personnes dans un même texte, avec curseurs ; les modifications hors ligne sont fusionnées |
| Projets | À plat | Sous-projets, chacun avec sa propre icône ; pour tâches, notes ou les deux ; chiffrés au choix |
| Hébergement | `npm`, hébergé sur Railway | Images Docker pour amd64 et arm64, `pnpm` |
| Versions | Exécution depuis les sources | Installateurs, APK signé et images via GitHub Actions |

</details>

## Licence

[MIT](../../LICENSE). Œuvre originale © 2026 [tomate_salat](https://github.com/tomate-salat).
