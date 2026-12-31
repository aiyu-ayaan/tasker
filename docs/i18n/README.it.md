<div align="center">

<img src="../brand/app-icon.svg" alt="Logo di Tasker" width="96" />

# Tasker

Un gestore di progetti self-hosted con attività, milestone, release, un design book e note.<br />
Dispone di app web, desktop e Android nativa che continuano a funzionare senza connessione.<br />
Lavori da solo? Dalla prossima release l'app desktop funzionerà anche senza server.

[![Latest release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![License: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Download:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#avvia-il-tuo-server)

[Tutti i download](#download) · [Avvia il tuo server](#avvia-il-tuo-server) · [Funzionalità](#funzionalità) · [Agenti AI](#agenti-ai) · [Screenshot](#screenshot) · [Sviluppo](#sviluppo)

**Lingue:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · Italiano · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Filmato di lancio di Tasker: da una chat in streaming all'app finita" width="288" />

</div>

Esegui il backup dei tuoi dati prima di aggiornare.

![Il piano di un progetto: una release, la sua milestone e le attività](../screenshots/web-plan.png)

Il server è composto da due container con due file SQLite e gira su un Raspberry Pi. Il client web è in React, il server è
Node con Hono, la modifica in tempo reale è in Rust, l'app desktop è in Electron e l'app Android è in Kotlin con Compose.

## Avvio rapido

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Apri `http://localhost:3000` e crea il primo account; diventerà l'amministratore. Per un'altra macchina, immagini pronte
e TLS, consulta [Avvia il tuo server](#avvia-il-tuo-server).

## Funzionalità

### Pianificazione

- Milestone e attività annidate quanto vuoi, con stato, priorità, etichette e contrassegni
- Release con canali da spuntare e un changelog generato dalle attività completate
- Piano come elenco o schede, albero delle abilità e una timeline che fa previsioni in base al tuo ritmo
- Dipendenze tra attività, milestone e release, mostrate come grafo
- Ricerca (`/` o Ctrl+K), annullamento e un cestino da cui ripristinare o da svuotare con un clic

### Scrittura

- Un design book accanto alle attività: sezioni numerate, pilastri, glossario, domande aperte, decisioni e cataloghi;
  esportabile in PDF o Markdown
- Pagine di note annidate con link alle attività (`$142`); una pagina si apre accanto al piano, un'attività accanto alla pagina
- Markdown con checklist, immagini, file e disegni Excalidraw
- Diagrammi scritti come testo (Mermaid): diagrammi di flusso, architetture, sequenze, database e altro, in una scheda dedicata con
  cartelle; anche gli agenti AI possono scriverli
- Gli indirizzi diventano link, con un'anteprima della pagina collegata

### Collaborazione

- Condividi progetti (scegliendo quali sottoprogetti vede un link o una persona aggiunta) o singole pagine, e rendili di nuovo privati; fino a 200 persone possono scrivere contemporaneamente in una pagina
- Le modifiche appaiono su ogni dispositivo aperto senza ricaricare
- Accedi con email e password, Google, GitHub o Microsoft, e collegali a un unico account

### Crittografia e backup

- Progetti crittografati: testi, immagini e file vengono archiviati sigillati. Tutto funziona al loro interno tranne "Chiedi all'AI"
- Backup pianificati dell'intero server, con un messaggio quando uno fallisce ([docs/BACKUP.md](../BACKUP.md))
- Un progetto nel tuo repository GitHub, privato o pubblico, leggibile o crittografato, e ripristinabile da lì
  ([docs/GITHUB.md](../GITHUB.md))

## Agenti AI

Tasker ha un endpoint MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode e altri funzionano con progetti, pagine,
attività, release, design book e file, ed è disponibile una guida per spostarvi un'intera cartella. Il comando pronto per
ciascun agente si trova in **Impostazioni, Agenti AI**.

Il [plugin agente di Tasker](../../agent-plugin/README.md) aggiunge un hook di avvio sessione. Fornisce all'agente
le regole per scrivere piani, attività, decisioni e documenti in Tasker. In Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompt per iniziare

Collega prima l'endpoint MCP. Poi apri il tuo agente nel repository e incolla uno di questi prompt. Entrambi sono stati eseguiti con Claude
Sonnet su un piccolo repository di esempio, senza il plugin.

**Configura un progetto**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Sposta un progetto esistente in Tasker**

L'agente mostra prima il suo piano. Rispondi "yes" o indica cosa cambiare.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Nell'editor c'è anche "Chiedi all'AI", con il servizio scelto dal tuo amministratore, il
[plugin Godot](https://github.com/tomate-salat/godot-tasker) dell'autore originale e un'importazione dall'esportazione CSV di Codecks.

## Screenshot

Tutti i dati nelle immagini sono fittizi (`pnpm demo`).

**Web e desktop**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Panoramica: lavori in corso accanto alle ultime pagine" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Tema chiaro: il piano con una pagina accanto" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Albero delle abilità" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Timeline con previsione" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Design book: sezioni per maturità" />
  <img src="../screenshots/web-note.png" width="49%" alt="Una pagina di note con checklist e tabella" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: panoramica" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: piano" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: timeline" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: design book" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: progetti" />
</p>

## Download

| Piattaforma | Download | Requisiti |
| --- | --- | --- |
| Windows | [Installer (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 o successivo, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 o successivo |
| Server | [Immagini Docker](#avvia-il-tuo-server) | amd64 o arm64 |

Le versioni precedenti e le note di rilascio si trovano in [Releases](https://github.com/aiyu-ayaan/tasker/releases). L'app Android
chiede l'indirizzo del tuo server al primo avvio.

### Con o senza server

Dalla release successiva alla 0.0.1-alpha.5 in poi, l'app desktop chiede al primo avvio come vuoi usarla. Fino a quella versione
richiede un server.

| | Su questo computer | Con un server |
| --- | --- | --- |
| Per | Una persona, nessun account | Più persone |
| I tuoi dati | In una cartella su questo computer | Sul server |
| Attività, piano, pagine, diagrammi, design book | Sì | Sì |
| AI, sincronizzazione GitHub, agenti via MCP | Sì, configurati nelle Impostazioni | Sì, AI e GitHub configurati dall'amministratore |
| Condivisione, scrittura collaborativa, web e Android | No | Sì |
| Backup automatici | No: chiudi Tasker e copia la sua cartella (menu Server, "Apri la cartella dati di questo computer") | Sì |

Puoi cambiare questa scelta in seguito dal menu Server. I progetti non si spostano da una modalità all'altra da soli.

### Aggiornamenti

Le app cercano nuove release all'avvio e le installano dopo la tua conferma (l'AppImage, l'installer Windows e
l'APK). Puoi disattivarlo, o scegliere il canale alpha, beta o stable, nelle Impostazioni. L'app web avvisa soltanto che sul server
è disponibile una versione più recente.

### Desktop Linux (x86_64)

Installa o aggiorna, senza root:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Scarica la release stable più recente, altrimenti beta, altrimenti alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Se si avvia lentamente, installa `fuse3`.

### Windows

Scarica l'[installer](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) ed eseguilo.

### Android (8.0 o successivo)

Scarica l'[APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) e consenti l'installazione. Ciò che non è ancora stato provato è
elencato nella [issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Avvia il tuo server

Il server è disponibile come due immagini, per amd64 e arm64 (funziona su un Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` e `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Imposta `LIVE_SECRET` (`openssl rand -hex 32`) in `.env`. Per usare le immagini
pubblicate, aggiungi `docker-compose.override.yml`:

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
docker compose up -d            # without the override file: docker compose up -d --build
```

Apri `http://<host>:3000` e crea il primo account: diventerà l'amministratore. Fallo subito dopo l'avvio,
perché fino ad allora chiunque raggiunga il server può farlo.

| Variabile in `.env` | Predefinito | Cosa fa |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | L'app, l'unica porta di cui le persone hanno bisogno |
| `LIVE_PORT` | 3001 | Il server live, raggiungibile solo da questa macchina |
| `TASKER_INSECURE_COOKIE` | 0 | `1` consente l'accesso su http semplice |
| `BACKUP_KEY` | nessuna | Crittografa i backup. Senza di essa non ce ne sono. Conservala in un secondo posto |
| `SERVER_KEY` | creata dal server | Sigilla le chiavi dei progetti crittografati e dei provider AI nel database |

<details>
<summary><b>Backup, crittografia, AI, reverse proxy ed esecuzione senza Docker</b></summary>

**Backup** in `/admin`, Backup: un unico zip crittografato di tutto, pianificato, verso una cartella, S3, WebDAV o Google
Drive, con un messaggio su Telegram, ntfy, Gotify, Discord, Slack o un webhook. Richiede `BACKUP_KEY`. Come configurarlo,
ripristinarlo e spostarlo su un altro server: [docs/BACKUP.md](../BACKUP.md). Ognuno può anche tenere singoli progetti in un
proprio repository su GitHub, leggibile o crittografato: [docs/GITHUB.md](../GITHUB.md). Non servono né Postgres né Redis.

I progetti crittografati si aprono su ogni dispositivo su cui qualcuno accede, perché il server conserva le loro chiavi. Le sigilla con
`SERVER_KEY`, oppure con il file `server.key` accanto al database. Chi ha solo il database non può leggere nulla;
chi ha entrambi, o esegue il server, può farlo. Se quella chiave va persa, i progetti crittografati non possono più essere aperti. I backup
dal pannello admin la contengono, crittografata con `BACKUP_KEY`.

**L'AI** è disattivata finché un amministratore non la configura in `/admin`: scegli uno dei circa 290 servizi (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama e altri, o qualsiasi indirizzo che parli il protocollo di OpenAI), inserisci
una chiave, scegli un modello dall'elenco con i prezzi e indica quante volte le persone possono chiedere al giorno. Con più servizi, quello successivo risponde quando uno fallisce. Solo allora
"Chiedi all'AI" appare nell'editor. Il testo su cui si chiede e il titolo della sua pagina vengono inviati a quel servizio; i testi dei progetti crittografati non vengono mai inviati.
La stessa pagina mostra quanti token ha usato ciascuna persona.

**Raggiungilo da ovunque** tramite un reverse proxy con TLS (Caddy, nginx, Cloudflare Tunnel). Deve inoltrare i
WebSocket per `/live`; nginx necessita degli header `Upgrade` e `Connection`. Senza un server live, non bufferizzare
`/api/events`.

I cookie di accesso richiedono https (localhost è esente). Con `TASKER_INSECURE_COOKIE=1`, password e sessioni viaggiano
in chiaro, quindi usalo solo su una rete di cui ti fidi.

**Senza Docker:** `pnpm build`, poi `pnpm start` con `NODE_ENV=production` e `DATABASE_PATH` su un disco
persistente. Per scrivere insieme, avvia anche il programma da `live/` con lo stesso `LIVE_SECRET` e punta Tasker verso di esso con
`LIVE_URL` (predefinito `http://127.0.0.1:3001`). Le immagini vanno accanto al database o su uno storage compatibile con S3 tramite le
variabili `AWS_*`.

</details>

## Come funziona insieme

![Le app web, desktop e Android e gli strumenti comunicano con il server Tasker, che conserva i dati in SQLite e in una cartella o S3, passa la scrittura in tempo reale a un server Rust e raggiunge altri servizi solo se li configuri](../architecture.svg)

- **Un solo indirizzo.** App e strumenti parlano solo con il server Tasker. Questo inoltra la scrittura in tempo reale al server Rust, che
  i browser non raggiungono mai direttamente.
- **Leggero da eseguire.** Due container e due file SQLite. Tutto ciò che è nel riquadro tratteggiato è opzionale.

## Cosa gira in background

Nessuno deve avviare o sorvegliare nulla di tutto ciò. Parte con il server o l'app e riprende dopo un riavvio o una
connessione persa, salvo dove il testo indica diversamente.

![Quattro righe: la coda nelle app dal tocco al server e ritorno, i backup dalla pianificazione a ogni destinazione, i progetti modificati in attesa del proprio turno verso GitHub e i timer del server](../background.svg)

<details>
<summary><b>Coda, backup, GitHub e timer nel dettaglio</b></summary>

### La coda nelle app

Ciò che fai appare sullo schermo immediatamente; l'app lo invia da una coda, uno dopo l'altro, nell'ordine in cui l'hai fatto.
Su web e desktop si tratta di creare, modificare, spostare, ordinare, raggruppare, archiviare, eliminare e annullare. Android fa lo stesso.

| Cosa succede | Cosa fa l'app |
| --- | --- |
| Il server lo accetta | Niente altro da vedere. Una volta svuotata la coda, l'app carica lo stato attuale una volta |
| Nessuna connessione, o il server si sta avviando | Lo segnala, conserva la richiesta e riprova dopo 2 secondi, poi 4, 8 e così via fino a un minuto; subito quando torna la connessione |
| Il server lo rifiuta | La voce torna indietro, con un messaggio che spiega il perché |
| La risposta si perde lungo il percorso | L'app richiede di nuovo con la stessa chiave e il server risponde senza eseguirlo due volte |
| Qualcun altro ha cambiato qualcos'altro sulla stessa attività | Entrambe le modifiche restano. Nei testi e nelle etichette vengono unite |
| Qualcun altro ha cambiato la stessa cosa | Resta la sua modifica, e un messaggio lo segnala |
| Premi Annulla prima che venga inviato | Viene tolto dalla coda; il server non ne sa nulla |
| Premi Annulla dopo | Anche il percorso inverso passa attraverso la coda |

Non in coda: immagini e relative cartelle, disegni, duplicazione, conversione e ripristino dall'archivio. Attendono
che la coda sia vuota e richiedono una connessione.

La coda e una copia dei tuoi dati sono conservate sul dispositivo: l'app si apre senza connessione e ciò che è ancora in attesa
sopravvive alla chiusura. In un browser su http semplice, i progetti crittografati sono esclusi da quella copia.

### Backup del server

Il server controlla la pianificazione ogni 30 secondi. Viene eseguito un solo backup o ripristino alla volta. Se il server era spento all'ora
prevista, esegue un backup al ritorno online. Ogni destinazione aggiunta riceve una copia, quelle vecchie vengono eliminate in base al
numero scelto e i tuoi canali ricevono un messaggio. Altro in [docs/BACKUP.md](../BACKUP.md).

### Progetti su GitHub

Solo il server invia a GitHub, mai le app, così due dispositivi non fanno lo stesso commit due volte. Controlla una volta al
minuto cosa è dovuto e invia un progetto alla volta.

- **Quando:** ogni ora, 6 ore o giorno, dopo 10, 25 o 100 modifiche, oppure solo quando premi Sincronizza ora.
- **Mai troppo spesso:** un progetto parte da solo al massimo ogni 15 minuti, con il pulsante al massimo ogni 2 minuti, e
  ogni persona scrive al massimo 300 elementi all'ora. Questo evita che GitHub ti scambi per uno spammer.
- **Dopo un errore:** attende 15 minuti, poi 30, poi un'ora, fino a un giorno.

Altro in [docs/GITHUB.md](../GITHUB.md).

### Timer live sul server

| Cosa | Ogni quanto |
| --- | --- |
| La digitazione va a tutti nello stesso testo | raccolta per 50 ms |
| Cursori degli altri | raccolti per 100 ms |
| Un testo in fase di scrittura viene salvato nel database principale | 2 secondi dopo l'ultimo tasto, al più tardi dopo 10 |
| Segnale di vita sulle connessioni aperte | ogni 25 secondi |
| Le connessioni delle persone disconnesse vengono chiuse | ogni 15 secondi |
| Le immagini vengono abbinate alla loro cartella o S3 | subito dopo una modifica, e ogni 5 minuti per ciò che è fallito |
| Pianificazione backup | ogni 30 secondi |
| GitHub: cosa è dovuto | ogni minuto |

Per monitorare un server dall'esterno, interroga `/api/health` su Tasker; il server live risponde su `/health`, solo dalla stessa
macchina.

</details>

## Account e sicurezza

<details>
<summary><b>Registrazione, ruoli, password e blocco</b></summary>

- Chiunque possa raggiungere il server può creare un account, finché l'amministratore non chiude le registrazioni in `/admin`.
- Ognuno vede solo i propri progetti e quelli condivisi. L'amministratore vede inoltre l'elenco delle persone e le
  impostazioni delle immagini.
- Le password sono salvate come hash Argon2id, le sessioni come cookie HttpOnly (90 giorni con "Mantieni l'accesso").
- Vince il ruolo più alto applicabile: visualizzazione, modifica (cambiare, aggiungere e cestinare ciò che c'è dentro) o proprietario (condividere, cestinare il
  progetto, eliminare definitivamente). Le pagine seguono il proprio progetto e le pagine superiori.
- Le persone senza account possono al massimo modificare il testo di una pagina condivisa, mai le attività.
- Google, GitHub o Microsoft possono essere collegati a un account esistente, anche con un'altra email: al primo accesso
  con la sua password, o in seguito nelle impostazioni. Due account non vengono mai uniti solo perché l'email è la stessa.
- Un token di accesso non ha mai più diritti della persona che lo ha creato, e parte senza alcuno: ciò che un agente AI può leggere,
  creare, modificare o eliminare si imposta per progetto in Impostazioni, Agenti AI. Gli agenti possono chiedere l'accesso lì.
- I dati di utilizzo e il feedback sono disattivati. Con un tuo server [Dwell](https://github.com/aiyu-ayaan/Dwell) puoi attivarli
  in `/admin`. A ogni persona viene chiesto prima e può disattivare i dati di utilizzo nelle impostazioni, per tutti i suoi dispositivi
  contemporaneamente. Titoli, testi, nomi ed email non vengono mai inviati, e dei progetti crittografati non viene conteggiato nulla.
- L'accesso si blocca per 15 minuti dopo 10 tentativi falliti. Un indirizzo può creare 5 account all'ora.
- Password dimenticata: l'amministratore crea un link monouso in `/admin`. Per la password dell'amministratore stesso,
  `docker compose exec tasker node dist/server/index.js reset-password` stampa tale link.
- **Provenienza dalla versione con un solo account:** il tuo account diventa l'amministratore e mantiene tutti i suoi progetti.
  Esegui prima il backup del database; la versione precedente non potrà più aprirlo in seguito.

</details>

## Sviluppo

Richiede Node 22+, pnpm (`corepack enable`) e, per la modifica in tempo reale, Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` avvia con dati di esempio (cinque progetti, circa 5.000 attività) in un proprio database. Accedi con
`demo@example.com` / `demo-password-1234`. Senza cargo, avvia il server live in Docker con `pnpm dev:live`.

| Comando | Scopo |
| --- | --- |
| `pnpm check` | Controllo dei tipi |
| `pnpm test` | Test; quelli del server live richiedono `cargo build` in `live/`, altrimenti vengono saltati |
| `pnpm loadtest` | 200 persone in una pagina; richiede `cargo build --release` in `live/` |
| `pnpm build` / `pnpm start` | Build di produzione e avvio |
| `pnpm desktop` / `pnpm desktop:dist` | Avvia / impacchetta l'app desktop |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Crea / applica le migrazioni |

L'app Android è in `android/`; consulta [android/README.md](../../android/README.md). Come vengono create le release è descritto in
[docs/RELEASE.md](../RELEASE.md).

**Traduzione:** tutto il testo web è in [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 lingue in `src/shared/i18n/` e `android/`); cambia lingua in **Impostazioni, Lingua**.

## Contribuire

Segnalazioni di bug e idee sono benvenute come [issue](https://github.com/aiyu-ayaan/tasker/issues). Il piano è pubblico sulla
[bacheca di sviluppo](https://github.com/users/aiyu-ayaan/projects/4). Le modifiche passano attraverso una pull request; esegui prima
`pnpm check` e `pnpm test`.

## Basato su Tasker di tomate_salat

Tasker è stato creato da [**tomate_salat**](https://github.com/tomate-salat). L'idea e il cuore dell'app sono
suoi: il piano con release e milestone, l'albero delle abilità, la timeline con le sue previsioni, il grafo delle dipendenze,
il design book, i disegni, l'endpoint MCP e il [plugin Godot](https://github.com/tomate-salat/godot-tasker).
Lo ha costruito come uno strumento mirato e ben pensato per uno sviluppatore solitario e lo ha condiviso sotto licenza MIT, che è
ciò che ha reso possibile questo fork. Grazie. Se ti piace quello che vedi qui, fai una visita al suo lavoro.

<details>
<summary><b>Cosa ha aggiunto questo fork</b></summary>

Questo fork prende quello strumento per una sola persona e lo apre a più persone e più dispositivi.

| | L'originale | Questo fork |
| --- | --- | --- |
| Persone | Un account, volutamente | Account per più persone, ciascuno con i propri progetti |
| Condivisione | Nessuna | Un progetto o una pagina, con persone, tutti gli account o chiunque abbia il link; visualizza o modifica |
| Lingua | Tedesco | Inglese, con tutto il testo dell'interfaccia web in un unico file |
| Client | Web | Web, desktop (Linux, Windows) e un'app Android nativa per telefoni e tablet |
| Note | Descrizioni delle attività e design book | Anche pagine annidate con menu `/`, colonne, callout, equazioni e altro |
| Scrittura insieme | Schede e dispositivi mantenuti sincronizzati | Più persone in un testo, con cursori; le modifiche fatte offline vengono unite |
| Progetti | Piatti | Sottoprogetti, ciascuno con la propria icona; per attività, note o entrambi; crittografati se vuoi |
| Hosting | `npm`, ospitato su Railway | Immagini Docker per amd64 e arm64, `pnpm` |
| Release | Esecuzione da sorgente | Installer, un APK firmato e immagini da GitHub Actions |

</details>

## Licenza

[MIT](../../LICENSE). Opera originale © 2026 [tomate_salat](https://github.com/tomate-salat).
