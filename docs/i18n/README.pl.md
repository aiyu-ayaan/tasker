<div align="center">

<img src="../brand/app-icon.svg" alt="Logo Taskera" width="96" />

# Tasker

Samodzielnie hostowany menedżer projektów z zadaniami, kamieniami milowymi, wydaniami, księgą projektu i notatkami.<br />
Ma aplikacje webową, desktopową i natywną na Androida, które działają dalej bez połączenia z siecią.<br />
Pracujesz solo? Od następnego wydania aplikacja desktopowa będzie działać także bez serwera.

[![Najnowsze wydanie](https://img.shields.io/github/v/release/aiyu-ayaan/tasker?include_prereleases&label=version&logo=github)](https://github.com/aiyu-ayaan/tasker/releases)
[![Licencja: MIT](https://img.shields.io/github/license/aiyu-ayaan/tasker)](../../LICENSE)

**Pobierz:** [Windows](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) · [Linux](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) · [Android](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) · [Docker](#uruchom-własny-serwer)

[Wszystkie pliki do pobrania](#pobieranie) · [Uruchom własny serwer](#uruchom-własny-serwer) · [Funkcje](#funkcje) · [Agenci AI](#agenci-ai) · [Zrzuty ekranu](#zrzuty-ekranu) · [Rozwój](#rozwój)

**Języki:** [English](../../README.md) · [हिन्दी](README.hi.md) · [Español](README.es.md) · [Português (Brasil)](README.pt-BR.md) · [Bahasa Indonesia](README.id.md) · [العربية](README.ar.md) · [Français](README.fr.md) · [Русский](README.ru.md) · [Deutsch](README.de.md) · [Türkçe](README.tr.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Italiano](README.it.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · Polski · [বাংলা](README.bn.md) · [தமிழ்](README.ta.md) · [తెలుగు](README.te.md) · [मराठी](README.mr.md) · [ગુજરાતી](README.gu.md) · [ಕನ್ನಡ](README.kn.md) · [മലയാളം](README.ml.md) · [ਪੰਜਾਬੀ](README.pa.md) · [اردو](README.ur.md)

<img src="../tasker-launch.gif" alt="Film premierowy Taskera: od czatu na streamie do gotowej aplikacji" width="288" />

</div>

Zrób kopię zapasową swoich danych przed aktualizacją.

![Plan projektu: wydanie, jego kamień milowy i zadania](../screenshots/web-plan.png)

Serwer to dwa kontenery z dwoma plikami SQLite i działa na Raspberry Pi. Klient webowy to React, serwer to
Node z Hono, edycja na żywo to Rust, aplikacja desktopowa to Electron, a aplikacja na Androida to Kotlin z Compose.

## Szybki start

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
echo "LIVE_SECRET=$(openssl rand -hex 32)" >> .env
docker compose up -d --build
```

Otwórz `http://localhost:3000` i utwórz pierwsze konto — zostanie ono administratorem. Informacje o innym serwerze, gotowych
obrazach i TLS znajdziesz w sekcji [Uruchom własny serwer](#uruchom-własny-serwer).

## Funkcje

### Planowanie

- Kamienie milowe i zadania zagnieżdżone tak głęboko, jak chcesz, ze statusem, priorytetem, etykietami i oznaczeniami
- Wydania z kanałami do odhaczania oraz listą zmian tworzoną z ukończonych zadań
- Plan w formie listy lub kart, drzewko umiejętności oraz oś czasu prognozująca na podstawie Twojego tempa
- Zależności między zadaniami, kamieniami milowymi i wydaniami przedstawione jako graf
- Wyszukiwanie (`/` lub Ctrl+K), cofanie zmian oraz kosz, z którego można przywrócić elementy lub opróżnić go jednym przyciskiem

### Pisanie

- Księga projektu obok zadań: numerowane sekcje, filary, słownik, otwarte pytania, decyzje i katalogi;
  eksport do PDF lub Markdown
- Zagnieżdżone strony notatek z odnośnikami do zadań (`$142`); strona otwiera się obok planu, a zadanie obok strony
- Markdown z listami kontrolnymi, obrazami, plikami i rysunkami Excalidraw
- Diagramy zapisywane jako tekst (Mermaid): schematy blokowe, architektura, sekwencje, bazy danych i inne, w osobnej karcie z
  folderami; agenci AI też mogą je tworzyć
- Adresy zamieniają się w linki z podglądem strony, do której prowadzą

### Praca zespołowa

- Udostępnianie projektów (z wyborem, które podprojekty widzi osoba z linku lub dodany użytkownik) albo pojedynczych stron, oraz przywracanie im prywatności; w jednej stronie może pisać jednocześnie do 200 osób
- Zmiany pojawiają się na każdym otwartym urządzeniu bez odświeżania
- Logowanie za pomocą e-maila i hasła, Google, GitHub lub Microsoft oraz łączenie ich z jednym kontem

### Szyfrowanie i kopie zapasowe

- Projekty szyfrowane: teksty, obrazy i pliki są przechowywane w postaci zaszyfrowanej. Działa w nich wszystko oprócz „Zapytaj AI”
- Kopie zapasowe całego serwera według harmonogramu, z powiadomieniem w razie błędu ([docs/BACKUP.md](../BACKUP.md))
- Projekt we własnym repozytorium GitHub, prywatnym lub publicznym, czytelnym lub zaszyfrowanym, z możliwością przywrócenia stamtąd
  ([docs/GITHUB.md](../GITHUB.md))

## Agenci AI

Tasker udostępnia punkt końcowy MCP. Claude Code, Antigravity, Codex, GitHub Copilot, OpenCode i inne narzędzia współpracują z projektami, stronami,
zadaniami, wydaniami, księgą projektu i plikami, a wbudowany przewodnik pomaga przenieść cały folder. Gotowe polecenie dla
każdego agenta znajduje się w **Ustawienia, Agenci AI**.

[Wtyczka agenta Tasker](../../agent-plugin/README.md) dodaje hook startowy sesji. Przekazuje
agentowi zasady zapisywania planów, zadań, decyzji i dokumentacji w Taskerze. W Claude Code:

```sh
claude plugin marketplace add aiyu-ayaan/tasker
claude plugin install tasker-agent@tasker-agent
```

### Przykładowe prompty na start

Najpierw połącz punkt końcowy MCP. Następnie otwórz swojego agenta w repozytorium i wklej jeden z poniższych promptów. Oba były testowane z Claude
Sonnet na małym przykładowym repozytorium, bez wtyczki.

**Konfiguracja projektu**

```text
Set up this repository in Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, fields, markdown) and call `list_projects`. Reuse the project of this repository if there is one, else create it with mode `both`.
2. From the README, docs and code, add a page "Status and now", a page "Decisions", design book sections (what it is, parts, features, global rules, visual design) and a task for each piece of work that is still open.
3. Do not invent dates, versions or decisions. Copy no secrets or .env values. Change nothing in the repository except adding the Tasker project name and ID to AGENTS.md.
4. At the end, list what you created and what you left empty, with the reason.
```

**Przeniesienie istniejącego projektu do Taskera**

Agent najpierw pokazuje swój plan. Odpowiedz „tak” lub wskaż, co zmienić.

```text
Move this project's docs and TODO lists into Tasker (MCP server `tasker`).
1. Read `guide` (topics overview, migrate, fields, markdown) and look at the folder. Tell me what you found and the structure you intend, and wait for my yes before you create anything.
2. Documentation becomes pages with the full text, not summarised. TODO lists and roadmaps become milestones and tasks; ticked lines are done.
3. Never copy .env files, keys or passwords. Delete and change nothing in the repository.
4. At the end, compare what you created with the files you read and say what you left out.
```

W edytorze dostępne jest także „Zapytaj AI” z usługą wybraną przez administratora,
[wtyczka do Godot](https://github.com/tomate-salat/godot-tasker) stworzona przez oryginalnego autora oraz import z eksportu CSV z Codecks.

## Zrzuty ekranu

Wszystkie dane na ilustracjach są przykładowe (`pnpm demo`).

**Wersja webowa i desktopowa**

<p>
  <img src="../screenshots/web-overview.png" width="49%" alt="Przegląd: bieżące prace obok najnowszych stron" />
  <img src="../screenshots/web-plan-light.png" width="49%" alt="Jasny motyw: plan z otwartą stroną obok" />
  <img src="../screenshots/web-skill-tree.png" width="49%" alt="Drzewko umiejętności" />
  <img src="../screenshots/web-timeline.png" width="49%" alt="Oś czasu z prognozą" />
  <img src="../screenshots/web-design-book.png" width="49%" alt="Księga projektu: sekcje według dojrzałości" />
  <img src="../screenshots/web-note.png" width="49%" alt="Strona notatki z listą kontrolną i tabelą" />
</p>

**Android**

<p>
  <img src="../screenshots/android-overview.png" width="19%" alt="Android: przegląd" />
  <img src="../screenshots/android-plan.png" width="19%" alt="Android: plan" />
  <img src="../screenshots/android-timeline.png" width="19%" alt="Android: oś czasu" />
  <img src="../screenshots/android-design-book.png" width="19%" alt="Android: księga projektu" />
  <img src="../screenshots/android-projects.png" width="19%" alt="Android: projekty" />
</p>

## Pobieranie

| Platforma | Plik do pobrania | Wymagania |
| --- | --- | --- |
| Windows | [Instalator (.exe)](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) | Windows 10 lub nowszy, 64-bit |
| Linux | [AppImage](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.AppImage) | x86_64 |
| Android | [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) | Android 8.0 lub nowszy |
| Serwer | [Obrazy Docker](#uruchom-własny-serwer) | amd64 lub arm64 |

Starsze wersje i informacje o wydaniach znajdują się w sekcji [Wydania](https://github.com/aiyu-ayaan/tasker/releases). Aplikacja na Androida
pyta o adres serwera przy pierwszym uruchomieniu.

### Z serwerem lub bez serwera

Od wydania po 0.0.1-alpha.5 aplikacja desktopowa przy pierwszym uruchomieniu pyta, jak chcesz z niej korzystać. Do tamtej wersji
wymagała serwera.

| | Na tym komputerze | Z serwerem |
| --- | --- | --- |
| Dla kogo | Jedna osoba, bez konta | Wiele osób |
| Twoje dane | W folderze na tym komputerze | Na serwerze |
| Zadania, plan, strony, diagramy, księga projektu | Tak | Tak |
| AI, synchronizacja z GitHub, agenci przez MCP | Tak, konfiguracja w Ustawieniach | Tak, AI i GitHub konfigurowane przez administratora |
| Udostępnianie, wspólne pisanie, wersja webowa i Android | Nie | Tak |
| Automatyczne kopie zapasowe | Nie: zamknij Taskera i skopiuj jego folder (menu Serwer, „Otwórz folder danych tego komputera”) | Tak |

Możesz to później zmienić w menu Serwer. Projekty nie przenoszą się między trybami samoczynnie.

### Aktualizacje

Aplikacje sprawdzają nowe wydania przy starcie i instalują je po Twoim potwierdzeniu (AppImage, instalator Windows oraz
APK). Możesz to wyłączyć lub wybrać kanał alpha, beta albo stable w Ustawieniach. Aplikacja webowa informuje jedynie, że serwer
ma nowszą wersję.

### Linux desktop (x86_64)

Instalacja lub aktualizacja bez uprawnień roota:

```bash
curl -fsSL https://raw.githubusercontent.com/aiyu-ayaan/tasker/master/scripts/install-desktop.sh | sh
```

Skrypt pobiera najnowsze wydanie stable, w przeciwnym razie beta, w przeciwnym razie alpha.

```bash
# ... | sh -s -- --channel alpha    every build
# ... | sh -s -- --check            show the installed and newest version
# ... | sh -s -- --uninstall        remove it; settings are kept
```

Jeśli uruchamia się wolno, zainstaluj `fuse3`.

### Windows

Pobierz [instalator](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3-Setup.exe) i go uruchom.

### Android (8.0 lub nowszy)

Pobierz plik [APK](https://github.com/aiyu-ayaan/tasker/releases/download/v1.0.3/Tasker-1.0.3.apk) i zezwól na jego instalację. To, co nie zostało jeszcze przetestowane,
jest opisane w [zgłoszeniu #4](https://github.com/aiyu-ayaan/tasker/issues/4).

## Uruchom własny serwer

Serwer jest udostępniany jako dwa obrazy dla architektur amd64 i arm64 (działa na Raspberry Pi):
`ghcr.io/aiyu-ayaan/tasker` oraz `ghcr.io/aiyu-ayaan/tasker-live`.

```bash
git clone https://github.com/aiyu-ayaan/tasker.git && cd tasker
cp .env.example .env
```

Ustaw `LIVE_SECRET` (`openssl rand -hex 32`) w pliku `.env`. Aby użyć opublikowanych
obrazów, dodaj `docker-compose.override.yml`:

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

Otwórz `http://<host>:3000` i utwórz pierwsze konto: zostanie ono administratorem. Zrób to od razu po uruchomieniu,
ponieważ do tego czasu może to zrobić każdy, kto ma dostęp do serwera.

| Zmienna w `.env` | Domyślnie | Do czego służy |
| --- | --- | --- |
| `TASKER_PORT` | 3000 | Aplikacja — jedyny port potrzebny użytkownikom |
| `LIVE_PORT` | 3001 | Serwer live, osiągalny tylko z tej maszyny |
| `TASKER_INSECURE_COOKIE` | 0 | `1` zezwala na logowanie po zwykłym http |
| `BACKUP_KEY` | brak | Szyfruje kopie zapasowe. Bez niego nie są tworzone. Przechowuj go też w drugim miejscu |
| `SERVER_KEY` | tworzony przez serwer | Pieczętuje klucze szyfrowanych projektów i dostawców AI w bazie danych |

<details>
<summary><b>Kopie zapasowe, szyfrowanie, AI, reverse proxy i uruchamianie bez Dockera</b></summary>

**Kopie zapasowe** w `/admin`, Kopie zapasowe: jedno zaszyfrowane archiwum zip ze wszystkim, według harmonogramu, do folderu, S3, WebDAV lub Google
Drive, z powiadomieniem na Telegram, ntfy, Gotify, Discord, Slack lub webhook. Wymaga `BACKUP_KEY`. Jak skonfigurować,
przywrócić i przenieść na inny serwer: [docs/BACKUP.md](../BACKUP.md). Każdy może też trzymać pojedyncze projekty we własnym
repozytorium na GitHubie, czytelne lub zaszyfrowane: [docs/GITHUB.md](../GITHUB.md). Nie jest potrzebny ani Postgres, ani Redis.

Projekty szyfrowane otwierają się na każdym urządzeniu, na którym użytkownik się zaloguje, ponieważ serwer przechowuje ich klucze. Pieczętuje je za pomocą
`SERVER_KEY` lub pliku `server.key` obok bazy danych. Kto ma samą bazę danych, nic nie przeczyta;
kto ma oba elementy albo zarządza serwerem, ma dostęp. W razie utraty tego klucza zaszyfrowanych projektów nie da się już otworzyć. Kopie zapasowe
z panelu administratora zawierają ten klucz, zaszyfrowany przy użyciu `BACKUP_KEY`.

**AI** jest wyłączone, dopóki administrator nie skonfiguruje go w `/admin`: wybierz jedną z około 290 usług (OpenAI, Anthropic,
Google, NVIDIA, OpenRouter, OpenCode Zen, Ollama i inne, albo dowolny adres obsługujący protokół OpenAI), wpisz
klucz, wybierz model z listy z cenami i określ dzienny limit zapytań. Przy kilku usługach kolejna odpowiada, gdy poprzednia zawiedzie. Dopiero wtedy
w edytorze pojawia się „Zapytaj AI”. Pytany fragment tekstu i tytuł strony trafiają do tej usługi; teksty projektów szyfrowanych nigdy tam nie trafiają.
Ta sama strona pokazuje, ile tokenów zużyła każda osoba.

**Dostęp z dowolnego miejsca** przez reverse proxy z TLS (Caddy, nginx, Cloudflare Tunnel). Musi przekazywać
połączenia WebSocket dla `/live`; nginx wymaga nagłówków `Upgrade` i `Connection`. Bez serwera live nie buforuj
`/api/events`.

Pliki cookie sesji wymagają https (localhost jest zwolniony). Przy `TASKER_INSECURE_COOKIE=1` hasła i sesje przesyłane są
nieszyfrowane, więc używaj tej opcji wyłącznie w zaufanej sieci.

**Bez Dockera:** `pnpm build`, a potem `pnpm start` z `NODE_ENV=production` i `DATABASE_PATH` na trwałym
dysku. Do wspólnego pisania uruchom też program z katalogu `live/` z tym samym `LIVE_SECRET` i wskaż go Taskerowi przez
`LIVE_URL` (domyślnie `http://127.0.0.1:3001`). Obrazy trafiają obok bazy danych lub do pamięci kompatybilnej z S3 przez
zmienne `AWS_*`.

</details>

## Jak to działa razem

![Aplikacje webowa, desktopowa i na Androida oraz narzędzia komunikują się z serwerem Taskera, który przechowuje dane w SQLite i folderze lub S3, przekazuje edycję na żywo do serwera w Ruście i łączy się z innymi usługami tylko po ich skonfigurowaniu](../architecture.svg)

- **Jeden adres.** Aplikacje i narzędzia komunikują się wyłącznie z serwerem Taskera. Przekazuje on edycję na żywo do serwera w Ruście, do którego
  przeglądarki nigdy nie łączą się bezpośrednio.
- **Mało do uruchomienia.** Dwa kontenery i dwa pliki SQLite. Wszystko w przerywanej ramce jest opcjonalne.

## Co działa w tle

Nikt nie musi tego uruchamiać ani pilnować. Uruchamia się razem z serwerem lub aplikacją i wznawia pracę po restarcie albo
utracie połączenia, z wyjątkiem sytuacji opisanych poniżej.

![Cztery wiersze: kolejka w aplikacjach od dotknięcia do serwera i z powrotem, kopie zapasowe według harmonogramu do każdego miejsca, zmienione projekty czekające na swoją kolej i wysyłane na GitHub oraz timery serwera](../background.svg)

<details>
<summary><b>Kolejka, kopie zapasowe, GitHub i timery w szczegółach</b></summary>

### Kolejka w aplikacjach

To, co robisz, pojawia się na ekranie od razu; aplikacja wysyła operacje z kolejki, jedna po drugiej, w kolejności ich wykonania.
W wersji webowej i desktopowej obejmuje to tworzenie, edycję, przenoszenie, sortowanie, grupowanie, archiwizowanie, usuwanie i cofanie. Android działa tak samo.

| Co się dzieje | Co robi aplikacja |
| --- | --- |
| Serwer akceptuje zmianę | Nic więcej nie widać. Gdy kolejka jest pusta, aplikacja raz wczytuje bieżący stan |
| Brak połączenia lub serwer się uruchamia | Informuje o tym, zachowuje żądanie i próbuje ponownie po 2 sekundach, potem po 4, 8 itd. aż do minuty; natychmiast po powrocie połączenia |
| Serwer odrzuca zmianę | Wpis wraca z komunikatem wyjaśniającym przyczynę |
| Odpowiedź ginie po drodze | Aplikacja pyta ponownie z tym samym kluczem, a serwer odpowiada bez wykonywania operacji drugi raz |
| Ktoś inny zmienił coś innego w tym samym zadaniu | Obie zmiany zostają zachowane. W tekstach i etykietach są scalane |
| Ktoś inny zmienił dokładnie to samo | Zostaje jego zmiana i pojawia się komunikat |
| Naciskasz Cofnij przed wysłaniem | Zmiana jest usuwana z kolejki; serwer nigdy się o niej nie dowiaduje |
| Naciskasz Cofnij później | Powrót do poprzedniego stanu też przechodzi przez kolejkę |

Poza kolejką: obrazy i ich foldery, rysunki, duplikowanie, konwertowanie oraz przywracanie z archiwum. Czekają one
aż kolejka będzie pusta i wymagają połączenia.

Kolejka i kopia Twoich danych są przechowywane na urządzeniu: aplikacja otwiera się bez połączenia, a oczekujące zmiany
przetrwają jej zamknięcie. W przeglądarce po zwykłym http szyfrowane projekty są pomijane w tej kopii.

### Kopie zapasowe serwera

Serwer sprawdza harmonogram co 30 sekund. Jednocześnie działa tylko jedna kopia zapasowa lub przywracanie. Jeśli serwer był wyłączony w
zaplanowanym czasie, wykona jedną kopię po powrocie. Każde dodane miejsce dostaje kopię, stare są usuwane zgodnie z
wybraną liczbą, a na Twoje kanały trafia wiadomość. Więcej w [docs/BACKUP.md](../BACKUP.md).

### Projekty na GitHubie

Tylko serwer wysyła zmiany na GitHuba, nigdy aplikacje, dzięki czemu dwa urządzenia nie zrobią tego samego commita dwa razy. Raz na
minutę sprawdza, co jest gotowe do wysłania, i wysyła po jednym projekcie naraz.

- **Kiedy:** co godzinę, co 6 godzin lub codziennie, po 10, 25 albo 100 zmianach, albo tylko po kliknięciu Synchronizuj teraz.
- **Nigdy za często:** projekt wysyła się samoczynnie najwyżej co 15 minut, przyciskiem najwyżej co 2 minuty, a
  każda osoba zapisuje najwyżej 300 elementów na godzinę. Chroni to przed uznaniem przez GitHuba za spam.
- **Po błędzie:** czeka 15 minut, potem 30, potem godzinę, aż do doby.

Więcej w [docs/GITHUB.md](../GITHUB.md).

### Timery na żywo na serwerze

| Co | Jak często |
| --- | --- |
| Pisanie trafia do wszystkich w tym samym tekście | zbierane przez 50 ms |
| Kursory innych osób | zbierane przez 100 ms |
| Pisany tekst jest zapisywany w głównej bazie danych | 2 sekundy po ostatnim klawiszu, najpóźniej po 10 |
| Sygnał życia na otwartych połączeniach | co 25 sekund |
| Połączenia wylogowanych osób są zamykane | co 15 sekund |
| Obrazy są uzgadniane z folderem lub S3 | krótko po zmianie oraz co 5 minut dla nieudanych |
| Harmonogram kopii zapasowych | co 30 sekund |
| GitHub: co wymaga wysłania | co minutę |

Aby monitorować serwer z zewnątrz, odpytaj `/api/health` w Taskerze; serwer live odpowiada pod `/health`, wyłącznie z tej samej
maszyny.

</details>

## Konto i bezpieczeństwo

<details>
<summary><b>Rejestracja, role, hasła i blokada konta</b></summary>

- Każdy, kto ma dostęp do serwera, może utworzyć konto, dopóki administrator nie wyłączy rejestracji w `/admin`.
- Każdy widzi tylko własne i udostępnione projekty. Administrator widzi dodatkowo listę osób oraz
  ustawienia obrazów.
- Hasła są przechowywane jako skróty Argon2id, a sesje jako pliki cookie HttpOnly (90 dni z opcją „Zapamiętaj mnie”).
- Wygrywa najwyższa pasująca rola: podgląd, edycja (zmiana, dodawanie i przenoszenie do kosza zawartości) lub właściciel (udostępnianie, przeniesienie
  projektu do kosza, trwałe usunięcie). Strony dziedziczą uprawnienia projektu i stron nadrzędnych.
- Osoby bez konta mogą co najwyżej zmieniać tekst udostępnionej strony, nigdy zadania.
- Google, GitHub lub Microsoft można połączyć z istniejącym kontem, nawet z innym adresem e-mail: przy pierwszym logowaniu
  za pomocą hasła lub później w ustawieniach. Dwa konta nigdy nie łączą się tylko dlatego, że mają ten sam e-mail.
- Token dostępu nigdy nie ma większych uprawnień niż osoba, która go utworzyła, i zaczyna bez żadnych: to, co agent AI może czytać,
  tworzyć, edytować lub usuwać, ustawia się dla każdego projektu w Ustawienia, Agenci AI. Agenci mogą tam poprosić o dostęp.
- Dane o użyciu i opinie są wyłączone. Z własnym serwerem [Dwell](https://github.com/aiyu-ayaan/Dwell) możesz je włączyć
  w `/admin`. Każda osoba jest najpierw pytana i może wyłączyć dane o użyciu w ustawieniach, jednocześnie dla wszystkich swoich urządzeń.
  Tytuły, teksty, imiona i adresy e-mail nigdy nie są wysyłane, a w projektach szyfrowanych nic nie jest zliczane.
- Logowanie blokuje się na 15 minut po 10 nieudanych próbach. Jeden adres może utworzyć 5 kont na godzinę.
- Zapomniane hasło: administrator tworzy jednorazowy link w `/admin`. Dla hasła samego administratora polecenie
  `docker compose exec tasker node dist/server/index.js reset-password` wypisze taki link.
- **Migracja z wersji z jednym kontem:** Twoje konto staje się kontem administratora i zachowuje wszystkie projekty.
  Najpierw zrób kopię zapasową bazy danych; starsza wersja nie będzie już w stanie jej otworzyć.

</details>

## Rozwój

Wymaga Node 22+, pnpm (`corepack enable`) oraz, do edycji na żywo, Rusta.

```bash
pnpm install
cp .env.example .env
pnpm dev                  # open http://localhost:5173
```

`pnpm demo` uruchamia aplikację z przykładowymi danymi (pięć projektów, około 5 000 zadań) we własnej bazie danych. Zaloguj się używając
`demo@example.com` / `demo-password-1234`. Bez cargo uruchom serwer live w Dockerze poleceniem `pnpm dev:live`.

| Polecenie | Przeznaczenie |
| --- | --- |
| `pnpm check` | Sprawdzanie typów |
| `pnpm test` | Testy; testy serwera live wymagają `cargo build` w `live/`, w przeciwnym razie są pomijane |
| `pnpm loadtest` | 200 osób na jednej stronie; wymaga `cargo build --release` w `live/` |
| `pnpm build` / `pnpm start` | Budowanie produkcyjne i uruchomienie |
| `pnpm desktop` / `pnpm desktop:dist` | Uruchomienie / spakowanie aplikacji desktopowej |
| `pnpm docker:up` / `docker:down` / `docker:logs` | Docker Compose |
| `pnpm db:generate` / `db:migrate` | Tworzenie / stosowanie migracji |

Aplikacja na Androida znajduje się w `android/`; zobacz [android/README.md](../../android/README.md). Sposób tworzenia wydań opisano w
[docs/RELEASE.md](../RELEASE.md).

**Tłumaczenie:** cały tekst interfejsu webowego znajduje się w [`src/shared/i18n/en.json`](../../src/shared/i18n/en.json) (27 języków w `src/shared/i18n/` i `android/`); język zmienisz w **Ustawienia, Język**.

## Współpraca

Zgłoszenia błędów i pomysły mile widziane jako [zgłoszenia](https://github.com/aiyu-ayaan/tasker/issues). Plan jest publiczny na
[tablicy rozwoju](https://github.com/users/aiyu-ayaan/projects/4). Zmiany trafiają przez pull requesty; najpierw uruchom
`pnpm check` i `pnpm test`.

## Oparte na Taskerze autorstwa tomate_salat

Tasker został stworzony przez [**tomate_salat**](https://github.com/tomate-salat). Pomysł i serce aplikacji pochodzą
od nich: plan z wydaniami i kamieniami milowymi, drzewko umiejętności, oś czasu z prognozą, graf zależności,
księga projektu, rysunki, punkt końcowy MCP oraz [wtyczka do Godot](https://github.com/tomate-salat/godot-tasker).
Zbudowali je jako skupione, przemyślane narzędzie dla jednego programisty i udostępnili na licencji MIT, co
umożliwiło powstanie tego forka. Dziękujemy. Jeśli podoba Ci się to, co tu widzisz, zajrzyj do ich projektu.

<details>
<summary><b>Co dodał ten fork</b></summary>

Ten fork bierze to jednoosobowe narzędzie i otwiera je na wiele osób oraz więcej urządzeń.

| | Oryginał | Ten fork |
| --- | --- | --- |
| Osoby | Celowo jedno konto | Konta dla wielu osób, każda z własnymi projektami |
| Udostępnianie | Brak | Projekt lub strona — wybranym osobom, wszystkim kontom lub każdemu z linkiem; podgląd lub edycja |
| Język | Niemiecki | Angielski, z całym tekstem interfejsu webowego w jednym pliku |
| Klienci | Web | Web, desktop (Linux, Windows) oraz natywna aplikacja na Androida na telefony i tablety |
| Notatki | Opisy zadań i księga projektu | Także zagnieżdżone strony z menu `/`, kolumnami, wyróżnieniami, równaniami i innymi elementami |
| Wspólne pisanie | Karty i urządzenia utrzymywane w synchronizacji | Wiele osób w jednym tekście, z kursorami; zmiany wprowadzone offline są scalane |
| Projekty | Płaska struktura | Podprojekty, każdy z własną ikoną; do zadań, notatek lub obu; opcjonalnie szyfrowane |
| Hosting | `npm`, hostowane na Railway | Obrazy Docker dla amd64 i arm64, `pnpm` |
| Wydania | Uruchamianie ze źródeł | Instalatory, podpisane APK i obrazy z GitHub Actions |

</details>

## Licencja

[MIT](../../LICENSE). Oryginalna praca © 2026 [tomate_salat](https://github.com/tomate-salat).
