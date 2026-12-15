# Designbuch – Umsetzungsplan

Der Reiter „Doku“ wird zum **Designbuch**: einem Game Design Document je Projekt. Maßstab ist der
Entwurf in `mockups/gdd/` und die Verhaltensliste [mockups/gdd/VERHALTEN.md](mockups/gdd/VERHALTEN.md).
Jede Zeile dort hat eine Kennung (A1, O5, L4 …). Dieser Plan ordnet jede Kennung genau einem Schritt
zu, und am Ende wird jede einzeln gegen den Entwurf abgeglichen.

Stand: 15.12.2026, vor Beginn der Umsetzung.

---

## 1. Grundsatz: Woran sich die Umsetzung messen lässt

1. **Der Entwurf ist die Vorgabe**, optisch und im Verhalten. Was in der App anders aussieht oder
   sich anders verhält, ist ein Fehler. Ausnahme: Zeilen, die in VERHALTEN.md mit „≠“ markiert und
   begründet sind.
2. **Erst den Entwurf vervollständigen, dann bauen.** Was der Entwurf nur andeutet (⚑ in
   VERHALTEN.md) oder gar nicht zeigt, aber gebraucht wird (Abschnitt C), wird zuerst **im Entwurf**
   gebaut und vom Nutzer abgenommen (Schritt 0). So entsteht nichts in der App, das vorher nicht im
   Entwurf zu sehen war.
3. **Jeder Schritt endet mit einem Abgleich** der Kennungen, die er abdeckt: Entwurf und App
   nebeneinander, dieselben Handgriffe in beiden, Screenshots in `mockups/gdd/vergleich/`. Die App
   läuft dabei gegen eine Wegwerf-Datenbank nach [BROWSER-TESTS.md](BROWSER-TESTS.md), mit den
   Beispieldaten des Entwurfs (Carnage Carnival), damit die Bilder vergleichbar sind.
4. **Die Logik des Entwurfs wird übernommen, nicht neu erfunden.** Gliederung umbauen, Nummern,
   Glossar-Erkennung und die Übersichts-Regeln stehen im Entwurf schon als Funktionen (`renumber`,
   `subEnd`, `insert`, `moveUnder`, `outdent`, `makeChapter`, `indent`, `step`, `markTerms`). Sie
   wandern als reine Funktionen nach `src/shared/` und bekommen Tests mit genau den Fällen, die im
   Entwurf geprüft wurden (Abschnitt E).
5. **Nur das Besprochene.** Keine zusätzlichen Regeln, Felder oder Ansichten, die im Entwurf nicht
   vorkommen.

---

## 2. Datenmodell

### Grundentscheidung: Abschnitte sind die bisherigen Doku-Seiten

Ein Abschnitt ist eine Aufgabe mit `doc = true`, wie die Doku-Seiten heute. Was das schon mitbringt
und deshalb nicht neu gebaut wird:

- die feste Verweisnummer (`$215`), auf der N1–N6 aufbauen;
- Titel, Beschreibung (Markdown), Bilder, Galerie, Zeichnungen;
- Suche, Papierkorb, Archiv, Änderungs-Strom zwischen Tabs und Geräten, Kopieren und Verschieben
  zwischen Projekten;
- die Ebenen über `parent_id` und die Reihenfolge über `sort_order`.

Neu ist nur, was der Entwurf zusätzlich zeigt:

| Was | Wo | Für |
|---|---|---|
| `maturity` (`idee` / `entwurf` / `fest` / `verworfen`) | neue Spalte an `task`, nur bei Doku-Seiten belegt | R1–R5 |
| höchstens 3 Ebenen | Prüfung im Server beim Anlegen und Verschieben | O1, O8 |
| Säulen | neue Tabelle `pillar` (`id`, `project_id`, `name`, `desc`, `order`) | S1–S9 |
| Abschnitt dient Säule | neue Tabelle `section_pillar` (`task_id`, `pillar_id`) | S7, S8, S9 |
| Glossar | neue Tabelle `term` (`id`, `project_id`, `term`, `desc`) | L1–L7 |
| Aufgabe setzt Abschnitt um | siehe Entscheidung D3 | U1–U5, Ü3, G1 „Ohne Aufgabe“ |
| Kataloge | neue Tabelle `catalog` (`id`, `project_id`, `name`, `columns` als JSON, `rows` als JSON), eingebettet mit `![[katalog:Name]]` wie Zeichnungen | T6–T9 |
| Verlauf | neue Tabelle `section_log` (`task_id`, `at`, `kind`, `before`, `after`) | V1, V2 |

Nummern (§3.2) werden **nicht** gespeichert (O2); sie werden aus Reihenfolge und Ebene berechnet.

### Migration der vorhandenen Doku

- Alle bestehenden Doku-Seiten werden Abschnitte mit Reifegrad **Idee** (D5).
- Seiten tiefer als Ebene 3 rücken auf Ebene 3 (wie O8), in ihrer Reihenfolge.
- Verweise auf Doku-Seiten (`$n`) bleiben gültig, weil sich die Nummern nicht ändern.
- Titelbilder von Doku-Seiten werden entfernt (D6); die Bilder selbst bleiben in der Galerie.

### Was alles die neuen Tabellen kennen muss

Server-Lesen beim Start (`boot`), Änderungs-Strom (`events.ts`), Papierkorb und Wiederherstellen,
Projekt löschen, kopieren und verschieben (`repo.ts`, Abschnitt „rowsFor/insertRows“), Codecks-Import
(Doc-Karten → Abschnitte, Ebene nach Verschachtelung). MCP und Godot-Plugin bekommen **nichts Neues**,
solange es nicht angefragt wird.

---

## 3. Schritte

Jeder Schritt: bauen → `npm run check` und `npm test` → Abgleich der genannten Kennungen im Browser
→ Ergebnis in die Abgleichstabelle (Abschnitt 5) → Commit.

### Schritt 0 – Entwurf vervollständigen (vor jeder Zeile App-Code)

Im Entwurf nachbauen und vom Nutzer abnehmen lassen:

- **N4/N5/N6** Verweis kopieren, `§`-Suche beim Schreiben, Umwandeln ausgeschriebener Nummern,
  Verweis auf gelöschten Abschnitt.
- **T9** Katalog anlegen und Spalten bearbeiten (Name, Typ: Zahl / Text / Bild / Aufgabe;
  hinzufügen, umbenennen, verschieben, löschen); Eintrag löschen.
- **U4** „Vorhandene verknüpfen“ und Verknüpfung lösen.
- **Ü3** „Abschnitt zuordnen“.
- **X2** Export: Dialog und Ergebnis (D9).
- **W1–W9** Schreiben im gesetzten Text: Cursor hinter jedem Block, Listen, Formatierung,
  Werkzeugleiste oben rechts statt der Links unter dem Abschnitt (T11), `/`-Menü. Der Nutzer probiert
  es im Entwurf aus, besonders das Weiterschreiben hinter Fragen, Entscheidungen, Katalogen und
  Zeichnungen.
- **C1–C6** aus Abschnitt 4.

Danach sind alle ⚑ in VERHALTEN.md aufgelöst, und die Liste wird um die neuen Kennungen ergänzt.

### Schritt 1 – Gemeinsame Logik mit Tests (`src/shared/`)

- `design.ts`: Nummerierung (O2), Teilbaum-Grenzen, Verschieben mit allen Regeln aus O3–O11,
  Kontrolle „höchstens 3 Ebenen“. Übernommen aus `mockups/gdd/app.js`.
- `glossary.ts`: Begriffserkennung (L5) – Groß/Klein egal, Endungen bis 3 Buchstaben, ganze Wörter,
  erstes Vorkommen je Abschnitt; Zählen der Vorkommen (L2).
- `designStats.ts`: Filter der Gliederung (G1), Warnungen der Übersicht (Ü2, K5), „Keiner Säule
  zugeordnet“ (S9), „Erste Schritte“ (E4).
- Tests mit den Fällen aus Abschnitt E dieses Plans.

Kennungen: O1–O3, O8, O9, L5 (Logik), G1, Ü2, K5, S9, E4 (Logik).

### Schritt 2 – Datenbank, Server, Schnittstelle

- Migration `0028_designbuch.sql`: Spalte `maturity`, Tabellen aus Abschnitt 2, Umzug der
  vorhandenen Doku (Ebenen, Reifegrad).
- `repo.ts`/`routes.ts`/`api.ts`: Anlegen, Ändern, Löschen für Säulen, Begriffe, Kataloge,
  Verknüpfungen; Verschieben von Abschnitten mit der Logik aus Schritt 1 (der Server prüft die
  Ebenen selbst); Verlauf schreiben.
- Änderungs-Strom, Papierkorb, Projekt kopieren/verschieben/löschen, Codecks-Import.
- Tests in `repo.test.ts`/`routes.test.ts`.

Kennungen: O1, O8 (Server-Seite), R1, V1, Datenteil von S, L, T6, U.

### Schritt 2a – Editor-Grundlage für gesetzten Text

Das größte technische Risiko, deshalb früh und für sich:

- Ein Editor, der gesetzten Text bearbeitet und **Markdown liest und schreibt**. Vorschlag:
  ProseMirror (über TipTap) – eine neue Abhängigkeit, die nur das Designbuch lädt. Beschreibungen
  von Aufgaben behalten ihr heutiges Textfeld.
- Eigene Knoten für alles, was im Designbuch besonders aussieht: Verweis-Chip (`$n`, §-Anzeige),
  Frage, Entscheidung, markierte Stelle mit Aufgabe, Katalog, Zeichnung, Bild. Festlegen der
  Schreibweise im Markdown (D4).
- Was es heute nur im Textfeld gibt, kommt in den neuen Editor: `$`-Suche, `§`-Suche (N5),
  `/`-Menü mit den vorhandenen Befehlen, Diktat, Ligaturen.
- **Rundreise-Test:** Jede vorhandene Doku-Beschreibung wird geladen und wieder gespeichert, ohne
  dass sich der Text ändert, außer an bewusst festgelegten Stellen (z. B. einheitliche
  Listenzeichen). Ein Test mit typischen Beschreibungen, ein einmaliger Lauf über eine Kopie der
  echten Daten.
- Abgleich: W1–W9 im Entwurf und im neuen Editor dieselben Handgriffe.

Kennungen: W1–W9, technische Grundlage für T3–T6, U1, N5.

### Schritt 3 – Grundgerüst der Ansicht

- Reiter „Design“ statt „Doku“ (A1), Ansicht `design` mit drei Spalten (A2), Leiste (A3),
  Dokument-Kopf (A5), Hell/Dunkel (A6). Adresse `/design`, `/docs` entfällt ohne Umleitung (D7).
- Gliederung links mit Punkten, Ring, Zählern, Filter, Sprung und Mitlaufen (G1–G8).
- Dokument am Stück mit Überschriften, Meta-Zeile, Lesetext in Serifenschrift (A4, T1, T2).
- Kontextfeld rechts mit Titel, Reifegrad, Säulen-Schaltern, Fragen, „Erwähnt in“ (K1–K5).
- Die bisherige Doku-Liste und die Doku-Karten fallen weg (D6).

Kennungen: A1–A6, G1–G8, T1, T2, R2–R5, K1–K5.

### Schritt 4 – Gliederung umbauen

- „Steht“-Auswahl (O4), Ziehen mit Linie, Etikett und blassem Teilbaum (O5), Tasten (O6),
  Pfeile ⇤ ⇥ (O7), Meldungen (O10, O11).

Kennungen: O4–O7, O10, O11.

### Schritt 5 – Verweise

- Ein Verweis auf einen Abschnitt erscheint überall – im Designbuch, in Beschreibungen von
  Aufgaben und Milestones, in der Suche – als „§3.2 Titel“ statt „📄 Titel“ (N1, N2).
- Kopieren, `§`-Suche, Umwandeln, Gelöschtes (N4–N6) wie in Schritt 0 festgelegt.

Kennungen: N1–N7.

### Schritt 6 – Säulen und Glossar

- Säulen-Karten, ＋/✕, Platzhalter, Farben, Erklärung, Chips, Kontextfeld (S1–S9).
- Glossar-Anhang, Zeilen, ＋ Begriff, „Ins Glossar“ aus Markierung, Erkennung im Text, Tooltip,
  Kontextfeld (L1–L7).

Kennungen: S1–S9, L1–L7.

### Schritt 7 – Blöcke im Text

- Leitfragen (T3), Fragen mit beantworten/wieder öffnen (T4, baut auf `questions.ts` auf),
  Entscheidungen (T5, Schreibweise nach D4), Kataloge mit Tabelle/Karten/＋ Aufgabe (T6–T9),
  Zeichnungen (T10), Block-Knöpfe (T11).

Kennungen: T3–T11.

### Schritt 8 – Umsetzung (Aufgaben)

- „＋ Aufgabe daraus“ aus Markierung mit markierter Stelle (U1, Schreibweise nach D4),
  Umsetzungsliste mit Segmentbalken (U2), ＋ Aufgabe (U3), Vorhandene verknüpfen (U4), Aufblinken
  (U5), Gegenstück im Aufgaben-Inspektor (C2).

Kennungen: U1–U5, C2.

### Schritt 9 – Neues Projekt

- Leerer Zustand, Vorlagen, Leitfragen, Erste Schritte (E1–E4).

Kennungen: E1–E4.

### Schritt 10 – Übersicht, Fragen & Entscheidungen, Verlauf

- Übersicht nach Reifegrad mit Warnungen und „Aufgaben ohne Design-Abschnitt“ (Ü1–Ü3).
- Fragen & Entscheidungen (F1).
- Verlauf im Kontextfeld mit Wort-Vergleich (V2).

Kennungen: Ü1–Ü3, F1, V2.

### Schritt 11 – Lesemodus und Export

Kennungen: X1, X2.

### Schritt 12 – Gesamtabgleich

Alle Kennungen noch einmal am Stück, in Hell und Dunkel, mit den Beispieldaten und mit einem leeren
Projekt. Ergebnis: Abgleichstabelle vollständig, jede Zeile „gleich“ oder „≠ begründet“. Erst dann
gilt das Designbuch als fertig. Danach: README und PHASE-2.md nachziehen.

---

## 4. Was der Entwurf noch nicht zeigt, die App aber braucht (in Schritt 0 klären)

- **C1 Bearbeiten im Dokument.** Entschieden: direkt im gesetzten Text, ohne Inspektor (D1, D1a).
  In Schritt 0 wird das Schreiben im Entwurf so nachgebaut, wie es in der App werden soll (W1–W9),
  damit der Nutzer es vorher ausprobieren kann.
- **C2 Die Aufgabe kennt ihren Abschnitt.** Im Aufgaben-Inspektor eine Zeile „Design: §3.2 Rüstung
  & Gear“ mit Sprung, Verknüpfen und Lösen. *Umgesetzt:* Menü mit allen Abschnitten und „Keiner“,
  ↗ springt ins Designbuch. Ohne Designbuch im Projekt fehlt die Zeile.
- **C3 Abschnitt löschen und verwerfen.** Kontextmenü in Gliederung und Dokument: Löschen (in den
  Papierkorb, mit allem darunter), Reifegrad, Verweis kopieren. *Umgesetzt* (Rechtsklick auf Zeile
  oder Titel), dazu „Hinspringen“ und „Unterabschnitt anlegen“.
- **C4 Auswahl und Inspektor.** Im Designbuch ersetzt das Kontextfeld den Inspektor. Wird ein
  Abschnitt woanders geöffnet (Suche, Verweis aus einer Aufgabe), springt Tasker ins Designbuch an
  die Stelle (D2).
- **C5 Schmale Fenster und Handy.** Der Entwurf zeigt nur die Breitansicht. *Umgesetzt:* Unter
  1360 px Fensterbreite klappt das Kontextfeld weg (Knopf „Kontext“), unter 960 px auch die
  Gliederung (Knopf „Gliederung“); die Leiste über dem Dokument bricht um.
- **C6 Mehrere Projekte.** Unter „Alle Projekte“ zeigt das Designbuch was? Vorschlag: Hinweis
  „Projekt wählen“, weil ein GDD zu einem Spiel gehört. *Umgesetzt so.*

---

## 5. Abgleichstabelle

Wird je Schritt gefüllt. Ergebnis: **gleich** · **≠ begründet** (mit Verweis auf VERHALTEN.md) ·
**offen**.

Stand 15.12.2026, nach dem Durchklicken mit den Beispieldaten aus dem Entwurf (Wegwerf-Datenbank)
und einem leeren Projekt. „Test“ heißt: abgedeckt durch `src/shared/design.test.ts` bzw.
`src/client/design/editor/markdown.test.ts`.

| Kennung | Ergebnis | Anmerkung |
|---|---|---|
| A1 | gleich (Browser 15.12.) |  |
| A2 | gleich (Browser 15.12.) | Grenzen um die App-Seitenleiste verschoben (C5) |
| A3 | gleich (Browser 15.12.) |  |
| A4 | gleich (Browser 15.12.) |  |
| A5 | gleich (Browser 15.12.) |  |
| A6 | umgesetzt, im Browser nicht eigens geprüft | nur Dunkel angesehen |
| G1 | gleich (Browser 15.12.) |  |
| G2 | gleich (Browser 15.12.) |  |
| G3 | gleich (Browser 15.12.) |  |
| G4 | gleich (Browser 15.12.) |  |
| G5 | gleich (Browser 15.12.) |  |
| G6 | gleich (Browser 15.12.) | nach einem Sprung bleibt der Abschnitt gewählt, auch bei kurzem Dokument |
| G7 | umgesetzt, im Browser nicht eigens geprüft |  |
| G8 | gleich (Browser 15.12.) |  |
| O1 | gleich (Test) |  |
| O2 | gleich (Test) |  |
| O3 | gleich (Test) |  |
| O4 | gleich (Browser 15.12.) | Fall 5 |
| O5 | umgesetzt, im Browser nicht eigens geprüft | Ziehen nur per Test der Ablage-Logik (Fälle 7, 8) |
| O6 | gleich (Browser 15.12.) | Tab, Strg+Z |
| O7 | umgesetzt, im Browser nicht eigens geprüft |  |
| O8 | gleich (Browser 15.12.) | Fall 5: „ein Abschnitt darunter rückt auf Ebene 3“ |
| O9 | gleich (Test) |  |
| O10 | gleich (Browser 15.12.) |  |
| O11 | gleich (Test) |  |
| N1 | gleich (Browser 15.12.) |  |
| N2 | gleich (Browser 15.12.) | Fall 9 |
| N3 | ≠ begründet | siehe VERHALTEN.md |
| N4 | umgesetzt, im Browser nicht eigens geprüft |  |
| N5 | umgesetzt, im Browser nicht eigens geprüft |  |
| N6 | umgesetzt, im Browser nicht eigens geprüft |  |
| N7 | gleich (Browser 15.12.) |  |
| R1 | gleich (Browser 15.12.) |  |
| R2 | gleich (Browser 15.12.) |  |
| R3 | gleich (Browser 15.12.) |  |
| R4 | gleich (Browser 15.12.) |  |
| R5 | gleich (Browser 15.12.) |  |
| S1 | gleich (Browser 15.12.) |  |
| S2 | gleich (Browser 15.12.) |  |
| S3 | gleich (Browser 15.12.) |  |
| S4 | gleich (Browser 15.12.) |  |
| S5 | umgesetzt, im Browser nicht eigens geprüft |  |
| S6 | gleich (Browser 15.12.) |  |
| S7 | gleich (Browser 15.12.) |  |
| S8 | gleich (Browser 15.12.) |  |
| S9 | umgesetzt, im Browser nicht eigens geprüft |  |
| T1 | gleich (Browser 15.12.) |  |
| T2 | gleich (Browser 15.12.) |  |
| T3 | gleich (Browser 15.12.) |  |
| T4 | gleich (Browser 15.12.) | Antwortfeld erst nach „beantworten“ (Fehler im Browser gefunden und behoben) |
| T5 | gleich (Browser 15.12.) |  |
| T6 | gleich (Browser 15.12.) | breite Kataloge scrollen in sich |
| T7 | umgesetzt, im Browser nicht eigens geprüft |  |
| T8 | umgesetzt, im Browser nicht eigens geprüft |  |
| T9 | umgesetzt, im Browser nicht eigens geprüft |  |
| T10 | umgesetzt, im Browser nicht eigens geprüft |  |
| T11 | ≠ begründet | ersetzt durch W8 |
| W1 | gleich (Browser 15.12.) |  |
| W2 | gleich (Browser 15.12.) | hinter Frage, Entscheidung, Katalog geschrieben |
| W3 | gleich (Browser 15.12.) | Frage → Frage → leere Frage → Text |
| W4 | umgesetzt, im Browser nicht eigens geprüft | Logik vorhanden, im Browser nicht gedrückt |
| W5 | gleich (Browser 15.12.) |  |
| W6 | gleich (Browser 15.12.) | Strg+B |
| W7 | gleich (Browser 15.12.) | „? “, Tab in Listen |
| W8 | ≠ begründet | nur beim Schreiben sichtbar |
| W9 | gleich (Browser 15.12.) | /ent → Entscheidung |
| U1 | gleich (Browser 15.12.) |  |
| U2 | gleich (Browser 15.12.) |  |
| U3 | umgesetzt, im Browser nicht eigens geprüft |  |
| U4 | umgesetzt, im Browser nicht eigens geprüft |  |
| U5 | umgesetzt, im Browser nicht eigens geprüft |  |
| U6 | gleich (Browser 15.12.) |  |
| K1 | gleich (Browser 15.12.) |  |
| K2 | gleich (Browser 15.12.) |  |
| K3 | gleich (Browser 15.12.) |  |
| K4 | gleich (Browser 15.12.) |  |
| K5 | gleich (Browser 15.12.) |  |
| K6 | gleich (Browser 15.12.) |  |
| L1 | gleich (Browser 15.12.) |  |
| L2 | gleich (Browser 15.12.) |  |
| L3 | umgesetzt, im Browser nicht eigens geprüft |  |
| L4 | gleich (Browser 15.12.) | Knopf in der Leiste |
| L5 | gleich (Browser 15.12.) |  |
| L5a | gleich (Test) |  |
| L6 | umgesetzt, im Browser nicht eigens geprüft |  |
| L7 | gleich (Browser 15.12.) |  |
| E1 | gleich (Browser 15.12.) |  |
| E2 | gleich (Browser 15.12.) |  |
| E3 | gleich (Test) |  |
| E4 | gleich (Browser 15.12.) |  |
| E5 | ≠ begründet | D8 |
| Ü1 | gleich (Browser 15.12.) |  |
| Ü2 | gleich (Browser 15.12.) |  |
| Ü3 | gleich (Browser 15.12.) |  |
| F1 | gleich (Browser 15.12.) | Verweise in Fragen und Begründungen als Namen (Fehler im Browser gefunden und behoben) |
| V1 | gleich (Test) |  |
| V2 | umgesetzt, im Browser nicht eigens geprüft | ohne Release angesehen |
| X1 | umgesetzt, im Browser nicht eigens geprüft |  |
| X2 | gleich (Browser 15.12.) | Dialog geöffnet; Druck und Download nicht ausgelöst |
| C1 | gleich (Browser 15.12.) |  |
| C2 | gleich (Browser 15.12.) | Inspektor-Zeile „Design“ mit Menü und ↗ |
| C3 | gleich (Browser 15.12.) | Rechtsklick in Gliederung und auf Titel |
| C4 | gleich (Browser 15.12.) |  |
| C5 | gleich (Browser 15.12.) | 1440 und 1000 px |
| C6 | umgesetzt, im Browser nicht eigens geprüft |  |

---

## 6. Entscheidungen

Getroffen am 15.12.2026:

- **D1 Bearbeiten:** Direkt im Dokument, wie im Entwurf: Text anklicken und weiterschreiben. Es
  öffnet sich kein Inspektor.
- **D1a Was man beim Schreiben sieht:** Der Text bleibt beim Schreiben **gesetzt** (fett ist fett,
  Verweise bleiben Chips, Fragen bleiben Kästen). Markdown-Zeichen sieht der Nutzer nie. Zwei
  Auflagen des Nutzers: Man muss **immer hinter einen Block schreiben können** (im Entwurf kam der
  Cursor nach einer Frage nicht weiter), und es braucht **Listen und Formatierung**. Beides steht
  als W1–W9 in VERHALTEN.md.
- **D2 Abschnitt außerhalb des Designbuchs öffnen** (Suche, Verweis aus einer Aufgabe): Tasker
  springt ins Designbuch an die Stelle.
- **D3 Aufgabe ↔ Abschnitt:** Eine Aufgabe gehört zu höchstens **einem** Abschnitt. Bewusst einfach
  gehalten; der Nutzer rechnet damit, das nach den ersten Wochen Nutzung umzubauen (denkbar etwa:
  Abschnitte ersetzen Kategorien). Deshalb nichts darauf aufbauen, was sich nur schwer wieder ändern
  lässt. **Seit 15.12.2026 umgesetzt:** Kategorien gibt es nicht mehr; Migration 0029 hat jede in einen
  Abschnitt umgewandelt. Abschnitte tragen Hintergrundbilder, die an der Stelle der Kategorie vererbt
  werden (Task → Markierung → Abschnitt → übergeordneter Abschnitt → Projekt).
- **D4 Schreibweise im gespeicherten Text** für die markierte Stelle (U1) und Entscheidungen (T5):
  Der Nutzer sieht sie wegen D1a nie; sie wird in Schritt 2a technisch festgelegt. Bedingung: Der
  gespeicherte Text bleibt Markdown, damit Suche, Export, MCP und Godot ihn weiter lesen können.
- **D5 Vorhandene Doku-Seiten** bekommen beim Umzug den Reifegrad **Idee**.
- **D6 Doku-Karten und Titelbilder** von Doku-Seiten fallen weg – sonst bekämen Aufgaben zu viele
  Sonderwege.
- **D7 Adresse:** `/design`. `/docs` entfällt **ohne** Umleitung; es gibt keine Verknüpfungen darauf.
- **D8 Eigene Vorlagen:** gestrichen (E5 entfällt).
- **D9 Export:** PDF über den Druckdialog des Browsers mit eigener Druckansicht, Markdown als
  Datei, „nur Festgelegt“ als Häkchen.
- **D10 Glossar-Erkennung:** nur im Designbuch, nicht in Beschreibungen von Aufgaben.

Abgeleitet aus einer früheren Festlegung des Nutzers (Werkzeugleiste der Beschreibung, 30.09.):
Aktionen, die dem Text etwas hinzufügen, stehen als **Icon-Knöpfe in einer Werkzeugleiste oben
rechts**, nicht als Text-Links darunter. Die Links „＋ Frage / ＋ Entscheidung / ＋ Katalog /
＋ Zeichnung“ unter jedem Abschnitt im Entwurf (T11) werden deshalb in Schritt 0 zu einer solchen
Leiste umgebaut und dem Nutzer gezeigt.

---

## 7. Testfälle aus dem Entwurf

Diese Fälle wurden im Entwurf durchgespielt und werden in Schritt 1 zu Tests. Ausgangslage sind die
Beispieldaten aus `mockups/gdd/app.js`.

1. Tab auf §3.4 Jubel-Leiste → §3.3.2.
2. Kapitel §4 Arena (mit 4.1, 4.2) unter §3.2 → Arena §3.2.1, Wellen §3.2.2, Händler §3.2.3; Meldung
   nennt 2 hochgerückte Abschnitte.
3. Shift+Tab auf §3.3.1 Bosse → §3.4, hinter Gegner; Jubel-Leiste wird §3.3.1.
4. Alt+↑ auf §3.1 Steuerung (erster unter Kampf) → §2.1, letzter unter Core Loop.
5. §3 Kampf per „Steht“ unter §2 → §2.1, die Unterabschnitte werden §2.1.1–§2.1.5: Bosse (wäre
   Ebene 4) rückt auf Ebene 3 hoch und steht hinter Gegner. Die Meldung nennt „ein Abschnitt
   darunter“. *(Berichtigt am 15.12.; vorher stand hier §2.2–§2.5.)*
6. Shift+Tab auf §4.2 Händler → §5; danach Alt+↑ → §4, vor Arena.
7. §5 Welt & Ton rechts unter Core Loop gezogen → §2.1.
8. §4.2 Händler weit rechts hinter §3.3.1 Bosse gezogen → §3.3.2.
9. Verweis im Text auf Rüstung & Gear zeigt nach Fall 5 „§2.1.2“. *(Berichtigt am 15.12.)*
10. „Erwähnt in“ von §3 Kampf führt §6 Permadeath **nicht** auf, obwohl dessen Text auf §3.2 verweist.
11. Glossar: „jubel“, „JUBEL“ und „Wellen“ werden erkannt; je Abschnitt nur das erste Vorkommen.
