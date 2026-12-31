<div align="center">

<img src="../brand/app-icon.svg" alt="Tasker-Logo" width="96" />

# Tasker

Ein selbst gehosteter Projektmanager mit Aufgaben, Meilensteinen, Releases, einem Design-Buch und Notizen.<br />
Er bietet Web-, Desktop- und native Android-Apps, die auch ohne Verbindung weiterarbeiten.<br />
Alleine unterwegs? Ab dem nächsten Release läuft die Desktop-App auch ohne Server.

[![Aktuelles Release](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Lizenz: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Download:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#eigenen-server-betreiben)

[Alle Downloads](#download) · [Eigenen Server betreiben](#eigenen-server-betreiben) · [Funktionen](#funktionen) · [KI-Agenten](#ki-agenten) · [Screenshots](#screenshots) · [Entwicklung](#entwicklung)

**Sprachen:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · Deutsch · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Polski](README.pl.md) · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Tasker-Launch-Film: vom Stream-Chat zur fertigen App" width="288" />

</div>

Sichere deine Daten vor jedem Update.

![Der Plan eines Projekts: ein Release, sein Meilenstein und Aufgaben](../screenshots/web-plan.png)

Der Server besteht aus zwei Containern mit zwei SQLite-Dateien und läuft auf einem Raspberry Pi. Der Web-Client nutzt React, der Server Node mit Hono, die Live-Bearbeitung Rust, die Desktop-App Electron und die Android-App Kotlin mit Compose.

## Schnellstart

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Öffne `http://localhost:3000` und erstelle das erste Konto; es wird zum Administrator. Für einen anderen Rechner, fertige Images und TLS siehe [Eigenen Server betreiben](#eigenen-server-betreiben).

## Funktionen

### Planung

- Meilensteine und Aufgaben beliebig tief verschachtelbar, mit Status, Priorität, Labels und Markierungen
- Releases mit Kanälen zum Abhaken und einem Changelog aus abgeschlossenen Aufgaben
- Plan als Liste oder Karten, Skill-Baum und eine Zeitleiste mit Prognose aus deinem Tempo
- Abhängigkeiten zwischen Aufgaben, Meilensteinen und Releases als Graph dargestellt
- Suche (`/` oder Strg+K), Rückgängig und ein Papierkorb zum Wiederherstellen oder Leeren mit einem Klick

### Schreiben

- Ein Design-Buch neben den Aufgaben: nummerierte Abschnitte, Säulen, Glossar, offene Fragen, Entscheidungen und Kataloge; Export als PDF oder Markdown
- Verschachtelte Notizseiten mit Verknüpfungen zu Aufgaben (`$142`); eine Seite öffnet sich neben dem Plan, eine Aufgabe neben der Seite
- Markdown mit Checklisten, Bildern, Dateien und Excalidraw-Zeichnungen
- Als Text geschriebene Diagramme (Mermaid): Flussdiagramme, Architektur, Sequenzen, Datenbanken und mehr in einem eigenen Tab mit Ordnern; auch KI-Agenten können sie schreiben
- Webadressen werden zu Links mit Vorschau der Zielseite

### Zusammenarbeit

- Projekte teilen (mit Auswahl, welche Unterprojekte ein Link oder eine eingeladene Person sieht) oder einzelne Seiten freigeben und wieder auf privat stellen; bis zu 200 Personen können gleichzeitig auf einer Seite schreiben
- Änderungen erscheinen auf jedem offenen Gerät ohne Neuladen
- Anmeldung mit E-Mail und Passwort, Google, GitHub oder Microsoft sowie Verknüpfung zu einem gemeinsamen Konto

### Verschlüsselung und Backups

- Verschlüsselte Projekte: Texte, Bilder und Dateien werden versiegelt gespeichert. Alles funktioniert darin außer „Ask AI“
- Geplante Backups des gesamten Servers mit Benachrichtigung bei Fehlern ([docs/BACKUP.md](../BACKUP.md))
- Ein Projekt im eigenen GitHub-Repository, privat oder öffentlich, lesbar oder verschlüsselt, sowie Wiederherstellung daraus ([docs/GITHUB.md](../GITHUB.md))

## KI-Agenten

Tasker bietet einen MCP-Endpunkt. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode und andere arbeiten mit Projekten, Seiten, Aufgaben, Releases, dem Design-Buch und Dateien, und es gibt eine Anleitung zum Importieren eines ganzen Ordners. Der fertige Befehl für jeden Agenten steht unter **Einstellungen, KI-Agenten**.

Das [Tasker-Agenten-Plugin](../../agent-plugin/README.md) fügt einen Session-Start-Hook hinzu. Es gibt dem Agenten die Regeln zum Schreiben von Plänen, Aufgaben, Entscheidungen und Dokumenten in Tasker. In Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Prompts zum Loslegen

Verbinde zuerst den MCP-Endpunkt. Öffne dann deinen Agenten im Repository und füge einen dieser Prompts ein. Beide wurden mit Claude Sonnet auf einem kleinen Beispiel-Repository ohne Plugin getestet.

**Ein Projekt einrichten**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Ein bestehendes Projekt nach Tasker umziehen**

Der Agent zeigt zuerst seinen Plan. Antworte mit „yes“ oder gib Änderungswünsche an.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

Außerdem gibt es „Ask AI“ im Editor mit dem vom Administrator gewählten Dienst, das [Godot-Plugin](https://github.com/tomate-salat/godot-tasker) des ursprünglichen Autors sowie einen Import aus dem CSV-Export von Codecks.

## Screenshots

Alle Daten in den Bildern sind erfunden (`pnpm demo`).

**Web und Desktop**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Übersicht: laufende Arbeit neben den neuesten Seiten" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Helles Design: der Plan mit einer Seite daneben" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Skill-Baum" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Zeitleiste mit Prognose" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Design-Buch: Abschnitte nach Reifegrad" />
  <img src="../screenshots/web-note.png" width="49%" alt="Eine Notizseite mit Checkliste und Tabelle" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: Übersicht" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: Plan" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: Zeitleiste" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: Design-Buch" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: Projekte" />
</p>

## Download

| Plattform | Download | Voraussetzungen |
| --- | --- | --- |
| Windows | [Installer (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 oder neuer, 64-Bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 oder neuer |
| Server | [Docker-Images](#eigenen-server-betreiben) | amd64 oder arm64 |

Ältere Versionen und Versionshinweise findest du unter [Releases](https://github.com/aiyu-ayaan/tasker/releases). Die Android-App fragt beim ersten Start nach der Adresse deines Servers.

### Mit oder ohne Server

Ab dem Release nach 0.0.1-alpha.5 fragt die Desktop-App beim ersten Start, wie du sie nutzen möchtest. Bis zu dieser Version wird ein Server benötigt.

| | Auf diesem Computer | Mit einem Server |
| --- | --- | --- |
| Für | Eine Person, ohne Konto | Mehrere Personen |
| Deine Daten | In einem Ordner auf diesem Computer | Auf dem Server |
| Aufgaben, Plan, Seiten, Diagramme, Design-Buch | Ja | Ja |
| KI, GitHub-Sync, Agenten über MCP | Ja, in den Einstellungen eingerichtet | Ja, KI und GitHub vom Administrator eingerichtet |
| Teilen, gemeinsames Schreiben, Web und Android | Nein | Ja |
| Automatische Backups | Nein: Tasker schließen und Ordner kopieren (Menü Server, „Datenordner dieses Computers öffnen“) | Ja |

Du kannst das später im Menü Server ändern. Projekte wechseln nicht von selbst von einer Seite zur anderen.

### Updates

Die Apps suchen beim Start nach neuen Releases und installieren sie nach deiner Bestätigung (AppImage, Windows-Installer und APK). In den Einstellungen kannst du das abschalten oder den Kanal alpha, beta oder stable wählen. Die Web-App weist nur darauf hin, dass auf dem Server eine neuere Version läuft.

### Linux-Desktop (x86_64)

Ohne Root installieren oder aktualisieren:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Das Skript nimmt das neueste stabile Release, sonst beta, sonst alpha.

```bash
# ... | sh -s -- --channel alpha    jeder Build
# ... | sh -s -- --check            installierte und neueste Version anzeigen
# ... | sh -s -- --uninstall        entfernen; Einstellungen bleiben erhalten
```

Falls der Start langsam ist, installiere `fuse3`.

### Windows

Lade den [Installer](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) herunter und führe ihn aus.

### Android (8.0 oder neuer)

Lade die [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) herunter und erlaube die Installation. Was noch ungetestet ist, steht in [Issue #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Eigenen Server betreiben

Der Server kommt als zwei Images für amd64 und arm64 (ein Raspberry Pi funktioniert):
`ghcr.io/aiyu-ayaan/tasker` und `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Setze `LIVE_SECRET` (`openssl rand -hex 32`) in `.env`. Um die veröffentlichten Images zu verwenden, füge `docker-compose.override.yml` hinzu:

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
docker compose up -d            # ohne Override-Datei: docker compose up -d --build
```

Öffne `http://<host>:3000` und erstelle das erste Konto: es wird zum Administrator. Erledige das direkt nach dem Start, da sich bis dahin jeder registrieren kann, der den Server erreicht.

| Variable in `.env` | Standard | Zweck |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | Die App – der einzige Port, den Nutzer brauchen |
| `LIVE_PORT` | 3001 | Der Live-Server, nur von diesem Rechner aus erreichbar |
| `TASKER_INSECURE_COOKIE` | 0 | `1` erlaubt Anmeldung über unverschlüsseltes http |
| `BACKUP_KEY` | keiner | Verschlüsselt Backups. Ohne ihn gibt es keine. An einem zweiten Ort aufbewahren |
| `SERVER_KEY` | vom Server erstellt | Versiegelt die Schlüssel verschlüsselter Projekte und KI-Anbieter in der Datenbank |

<details>
<summary><b>Backups, Verschlüsselung, KI, Reverse Proxy und Betrieb ohne Docker</b></summary>

**Backups** unter `/admin`, Backups: ein verschlüsseltes Zip-Archiv von allem, nach Zeitplan, in einen Ordner, S3, WebDAV oder Google Drive, mit Benachrichtigung über Telegram, ntfy, Gotify, Discord, Slack oder einen Webhook. Erfordert `BACKUP_KEY`. Einrichtung, Wiederherstellung und Umzug auf einen anderen Server: [docs/BACKUP.md](../BACKUP.md). Jeder kann auch einzelne Projekte in einem eigenen Repository auf GitHub ablegen, lesbar oder verschlüsselt: [docs/GITHUB.md](../GITHUB.md). Weder Postgres noch Redis wird benötigt.

Verschlüsselte Projekte öffnen sich auf jedem Gerät, auf dem man sich anmeldet, weil der Server ihre Schlüssel verwahrt. Er versiegelt sie mit `SERVER_KEY` oder der Datei `server.key` neben der Datenbank. Wer nur die Datenbank hat, kann nichts lesen; wer beides hat oder den Server betreibt, schon. Geht dieser Schlüssel verloren, lassen sich verschlüsselte Projekte nicht mehr öffnen. Backups aus dem Admin-Bereich enthalten ihn, verschlüsselt mit `BACKUP_KEY`.

**KI** ist deaktiviert, bis ein Administrator sie unter `/admin` einrichtet: Wähle einen von rund 290 Diensten (OpenAI, Anthropic, Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama und andere oder jede Adresse mit OpenAI-Protokoll), gib einen Schlüssel ein, wähle ein Modell aus der Preisliste und lege fest, wie oft pro Tag gefragt werden darf. Bei mehreren Diensten springt der nächste ein, wenn einer ausfällt. Erst dann erscheint „Ask AI“ im Editor. Der gefragte Text und der Seitentitel gehen an diesen Dienst; Texte aus verschlüsselten Projekten werden nie gesendet. Dieselbe Seite zeigt, wie viele Token jede Person verbraucht hat.

**Von überall erreichbar** über einen Reverse Proxy mit TLS (Caddy, nginx, Cloudflare Tunnel). Er muss WebSockets für `/live` durchleiten; nginx benötigt die Header `Upgrade` und `Connection`. Ohne Live-Server darf `/api/events` nicht gepuffert werden.

Anmelde-Cookies erfordern https (localhost ist ausgenommen). Mit `TASKER_INSECURE_COOKIE=1` werden Passwörter und Sitzungen unverschlüsselt übertragen; nutze das nur in einem vertrauenswürdigen Netz.

**Ohne Docker:** `pnpm build`, dann `pnpm start` mit `NODE_ENV=production` und `DATABASE_PATH` auf einem persistenten Datenträger. Für gemeinsames Schreiben starte außerdem das Programm aus `live/` mit demselben `LIVE_SECRET` und verweise mit `LIVE_URL` darauf (Standard `http://127.0.0.1:3001`). Bilder landen neben der Datenbank oder über die `AWS_*`-Variablen in einem S3-kompatiblen Speicher.

</details>

## Wie alles zusammenspielt

![Web-, Desktop- und Android-Apps sowie Werkzeuge sprechen mit dem Tasker-Server, der seine Daten in SQLite und einem Ordner oder S3 speichert, Live-Schreiben an einen Rust-Server weitergibt und andere Dienste nur bei Einrichtung kontaktiert](../architecture.svg)

- **Eine Adresse.** Apps und Werkzeuge sprechen nur mit dem Tasker-Server. Er leitet Live-Schreiben an den Rust-Server weiter, den Browser nie direkt erreichen.
- **Wenig Aufwand.** Zwei Container und zwei SQLite-Dateien. Alles im gestrichelten Rahmen ist optional.

## Was im Hintergrund läuft

Niemand muss das starten oder überwachen. Es beginnt mit dem Server oder der App und läuft nach einem Neustart oder Verbindungsabbruch weiter, sofern nichts anderes steht.

![Vier Zeilen: die Warteschlange in den Apps vom Tippen bis zum Server und zurück, Backups nach Zeitplan an jeden Ort, geänderte Projekte auf dem Weg zu GitHub und die Timer des Servers](../background.svg)

<details>
<summary><b>Warteschlange, Backups, GitHub und Timer im Detail</b></summary>

### Die Warteschlange in den Apps

Was du tust, erscheint sofort auf dem Bildschirm; die App sendet es nacheinander aus einer Warteschlange, genau in deiner Reihenfolge. Im Web und am Desktop betrifft das Erstellen, Bearbeiten, Verschieben, Sortieren, Gruppieren, Archivieren, Löschen und Rückgängigmachen. Android macht es genauso.

| Was passiert | Was die App tut |
| --- | --- |
| Der Server nimmt es an | Nichts weiter zu sehen. Sobald die Warteschlange leer ist, lädt die App einmal den aktuellen Stand |
| Keine Verbindung oder Server startet | Sie weist darauf hin, behält die Anfrage und versucht es nach 2 Sekunden erneut, dann nach 4, 8 usw. bis zu einer Minute; sofort wieder, wenn die Verbindung zurück ist |
| Der Server lehnt es ab | Der Eintrag wird zurückgesetzt, mit einer Meldung zum Grund |
| Die Antwort geht unterwegs verloren | Die App fragt mit demselben Schlüssel erneut an, und der Server antwortet, ohne es doppelt auszuführen |
| Jemand anderes hat etwas anderes an derselben Aufgabe geändert | Beide Änderungen bleiben erhalten. In Texten und Labels werden sie zusammengeführt |
| Jemand anderes hat dasselbe geändert | Dessen Stand bleibt, und eine Meldung informiert darüber |
| Du drückst Rückgängig vor dem Senden | Es wird aus der Warteschlange entfernt; der Server erfährt nie davon |
| Du drückst danach Rückgängig | Der Weg zurück läuft ebenfalls über die Warteschlange |

Nicht in der Warteschlange: Bilder und ihre Ordner, Zeichnungen, Duplizieren, Umwandeln und Wiederherstellen aus dem Archiv. Sie warten, bis die Warteschlange leer ist, und brauchen eine Verbindung.

Die Warteschlange und eine Kopie deiner Daten bleiben auf dem Gerät: Die App öffnet sich offline, und offene Einträge überleben das Schließen. Im Browser über unverschlüsseltes http werden verschlüsselte Projekte aus dieser Kopie ausgelassen.

### Backups des Servers

Der Server prüft alle 30 Sekunden den Zeitplan. Es läuft immer nur ein Backup oder eine Wiederherstellung gleichzeitig. War der Server zum geplanten Zeitpunkt aus, holt er ein Backup beim nächsten Start nach. Jeder eingerichtete Ort erhält eine Kopie, alte werden nach deiner Vorgabe gelöscht und deine Kanäle erhalten eine Nachricht. Mehr in [docs/BACKUP.md](../BACKUP.md).

### Projekte auf GitHub

Nur der Server sendet an GitHub, niemals die Apps, damit zwei Geräte nicht denselben Commit doppelt erzeugen. Er prüft jede Minute, was fällig ist, und sendet jeweils ein Projekt.

- **Wann:** stündlich, alle 6 Stunden oder täglich, nach 10, 25 oder 100 Änderungen oder nur per Klick auf Jetzt synchronisieren.
- **Nie zu oft:** Ein Projekt geht automatisch höchstens alle 15 Minuten, per Button höchstens alle 2 Minuten, und jede Person schreibt höchstens 300 Dinge pro Stunde. So hält GitHub dich nicht für einen Spammer.
- **Nach einem Fehler:** Er wartet 15 Minuten, dann 30, dann eine Stunde, bis zu einem Tag.

Mehr in [docs/GITHUB.md](../GITHUB.md).

### Live-Timer auf dem Server

| Was | Wie oft |
| --- | --- |
| Tippen geht an alle im selben Text | gesammelt für 50 ms |
| Cursor der anderen | gesammelt für 100 ms |
| Ein geschriebener Text wird in der Hauptdatenbank gespeichert | 2 Sekunden nach der letzten Taste, spätestens nach 10 |
| Lebenszeichen auf offenen Verbindungen | alle 25 Sekunden |
| Verbindungen abgemeldeter Personen werden geschlossen | alle 15 Sekunden |
| Bilder werden mit ihrem Ordner oder S3 abgeglichen | kurz nach einer Änderung und alle 5 Minuten bei Fehlschlägen |
| Backup-Zeitplan | alle 30 Sekunden |
| GitHub: Fälliges prüfen | jede Minute |

Für externe Server-Checks frage `/api/health` auf Tasker ab; der Live-Server antwortet auf `/health` nur vom selben Rechner.

</details>

## Konto und Sicherheit

<details>
<summary><b>Registrierung, Rollen, Passwörter und Sperre</b></summary>

- Jeder, der den Server erreicht, kann ein Konto erstellen, bis der Administrator die Registrierung unter `/admin` schließt.
- Alle sehen nur ihre eigenen und geteilte Projekte. Der Administrator sieht zusätzlich die Liste der Personen und die Bildeinstellungen.
- Passwörter werden als Argon2id-Hashes gespeichert, Sitzungen als HttpOnly-Cookies (90 Tage bei „Angemeldet bleiben“).
- Die höchste zutreffende Rolle gewinnt: Lesen, Bearbeiten (Inhalte ändern, hinzufügen und in den Papierkorb verschieben) oder Eigentümer (Teilen, Projekt in den Papierkorb verschieben, endgültig löschen). Seiten erben von ihrem Projekt und übergeordneten Seiten.
- Personen ohne Konto können höchstens den Text einer geteilten Seite ändern, niemals Aufgaben.
- Google, GitHub oder Microsoft lassen sich mit einem bestehenden Konto verknüpfen, auch mit anderer E-Mail: bei der ersten Anmeldung mit Passwort oder später in den Einstellungen. Zwei Konten werden nie bloß wegen gleicher E-Mail zusammengelegt.
- Ein Zugriffstoken hat nie mehr Rechte als die Person, die ihn erstellt hat, und beginnt ohne Rechte: Was ein KI-Agent lesen, erstellen, bearbeiten oder löschen darf, wird pro Projekt unter Einstellungen, KI-Agenten festgelegt. Agenten können dort Zugriff anfragen.
- Nutzungsdaten und Feedback sind aus. Mit einem eigenen [Dwell](https://github.com/aiyu-ayaan/Dwell)-Server lassen sie sich unter `/admin` einschalten. Jede Person wird vorher gefragt und kann Nutzungsdaten in den Einstellungen für alle Geräte gleichzeitig abschalten. Titel, Texte, Namen und E-Mails werden nie gesendet, und bei verschlüsselten Projekten wird nichts gezählt.
- Die Anmeldung sperrt nach 10 Fehlversuchen für 15 Minuten. Eine Adresse kann höchstens 5 Konten pro Stunde erstellen.
- Passwort vergessen: Der Administrator erstellt unter `/admin` einen Einmal-Link. Für das eigene Passwort des Administrators gibt `docker compose exec tasker node dist/server/index.js reset-password` einen solchen Link aus.
- **Umstieg von der Einzelkonto-Version:** Dein Konto wird zum Administrator und behält alle Projekte. Sichere vorher die Datenbank; die ältere Version kann sie danach nicht mehr öffnen.

</details>

## Entwicklung

Benötigt Node 22+, pnpm (`corepack enable`) und für Live-Bearbeitung Rust.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # öffne http://localhost:5173
```

`pnpm demo` startet mit Beispieldaten (fünf Projekte, rund 5.000 Aufgaben) in einer eigenen Datenbank. Anmeldung mit `demo@example.com` / `demo-password-1234`. Ohne Cargo lässt sich der Live-Server über `pnpm dev:live` in Docker starten.

| Befehl | Zweck |
| --- | --- |
| `pnpm check` | Typprüfung |
| `pnpm test` | Tests; die des Live-Servers benötigen `cargo build` in `live/`, sonst werden sie übersprungen |
| `pnpm loadtest` | 200 Personen auf einer Seite; benötigt `cargo build --release` in `live/` |
| `pnpm build` / `pnpm start` | Produktions-Build und Start |
| `pnpm desktop` / `pnpm desktop:dist` | Desktop-App starten / paketieren |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Migrationen erstellen / anwenden |

Die Android-App liegt in `android/`; siehe [android/README.md](../../android/README.md). Wie Releases gebaut werden, steht in [docs/RELEASE.md](../RELEASE.md).

**Übersetzen:** Alle Web-Texte stehen in [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 Sprachen in `src/shared/i18n/` und `android/`); wechsle die Sprache unter **Einstellungen, Sprache**.

## Mitwirken

Fehlerberichte und Ideen sind als [Issues](https://github.com/aiyu-ayaan/tasker/issues) willkommen. Der Plan ist öffentlich auf dem [Entwicklungs-Board](https://github.com/users/aiyu-ayaan/projects/4). Änderungen laufen über einen Pull Request; führe vorher `pnpm check` und `pnpm test` aus.

## Aufgebaut auf tomate_salats Tasker

Tasker wurde von [**tomate_salat**](https://github.com/tomate-salat) geschaffen. Die Idee und das Herz der App stammen von dort: der Plan mit Releases und Meilensteinen, der Skill-Baum, die Zeitleiste mit Prognose, der Abhängigkeitsgraph, das Design-Buch, Zeichnungen, der MCP-Endpunkt und das [Godot-Plugin](https://github.com/tomate-salat/godot-tasker). Entwickelt als fokussiertes, durchdachtes Werkzeug für Solo-Entwickler und unter der MIT-Lizenz geteilt – das hat diesen Fork erst möglich gemacht. Danke. Wenn dir gefällt, was du hier siehst, schau dir das Originalprojekt an.

<details>
<summary><b>Was dieser Fork hinzugefügt hat</b></summary>

Dieser Fork öffnet das Ein-Personen-Werkzeug für mehrere Menschen und weitere Geräte.

| | Das Original | Dieser Fork |
| --- | --- | --- |
| Personen | Bewusst ein Konto | Konten für mehrere Personen, jeweils mit eigenen Projekten |
| Teilen | Keines | Projekt oder Seite, mit Personen, allen Konten oder jedem mit Link; Lesen oder Bearbeiten |
| Sprache | Deutsch | Englisch, mit allen Web-Oberflächentexten in einer Datei |
| Clients | Web | Web, Desktop (Linux, Windows) und eine native Android-App für Smartphones und Tablets |
| Notizen | Aufgabenbeschreibungen und das Design-Buch | Zusätzlich verschachtelte Seiten mit `/`-Menü, Spalten, Callouts, Gleichungen und mehr |
| Gemeinsames Schreiben | Tabs und Geräte synchron | Mehrere Personen in einem Text mit Cursorn; Offline-Änderungen werden zusammengeführt |
| Projekte | Flach | Unterprojekte, jeweils mit eigenem Symbol; für Aufgaben, Notizen oder beides; auf Wunsch verschlüsselt |
| Hosting | `npm`, gehostet auf Railway | Docker-Images für amd64 und arm64, `pnpm` |
| Releases | Aus dem Quellcode | Installer, signierte APK und Images über GitHub Actions |

</details>

## Lizenz

[MIT](../../LICENSE). Ursprüngliches Werk © 2026 [tomate_salat](https://github.com/tomate-salat).
