# Gitwerk

Ein Git-Client als [Electron](https://www.electronjs.org)-App: Node im Hauptprozess, Svelte 5 + Vite in der
Oberfläche (gebaut mit electron-vite), Git über simple-git.

## Voraussetzungen

Node.js 22 oder neuer und Git.

## Starten

```bash
npm install          # Abhängigkeiten installieren (Electron lädt sein Binary beim ersten Start)
npm run dev          # starten, lädt Änderungen an der Oberfläche sofort neu
npm run typecheck    # TypeScript und Svelte prüfen (svelte-check)
npm run build        # Haupt-, Preload- und Oberflächen-Code nach out/ bauen
npm run dist         # fertige App lokal bauen, ohne Upload (electron-builder --publish never)
```

Ein Repository kann beim Start übergeben werden: `GITWERK_OPEN=/pfad/zum/repo npm run dev`.

## Funktionen

- Verlauf aller Branches mit Commit-Graph (virtualisiert, bis 5000 Commits), Suche nach Nachricht, Autor, Ref, SHA sowie Code-Inhalt (`-S` / `-G` Pickaxe)
- Änderungen: Stage / Unstage einzeln oder alle, Änderungen verwerfen, `.gitignore`-Helfer für neue Dateien
- Diff groß in der Mitte, untereinander oder nebeneinander, geänderte Wörter hervorgehoben, Schriftgröße per A−/A+
- Zwei beliebige Commits, Branches oder Tags vergleichen (`A..B` direkt oder `A...B` über Merge-Base)
- Datei-Historie (folgt Umbenennungen), Blame je Datei (auch für ältere Stände) und Wiederherstellen einzelner Dateien aus älteren Ständen
- Commit mit Beschreibung, Amend, optionalem GPG/SSH-Signieren (`-S`), ⌘/Strg + Enter
- Commit-Details mit Dateiliste, Signatur-Status und Diff je Datei
- Branches: erstellen, auschecken (auch Remote-Branches), mergen (Standard, `--no-ff`, `--squash`), löschen (lokal und auf Remote)
- Fetch, Pull (nur Fast-Forward, mit Rebase oder mit Merge – Standard in den Einstellungen, Rechtsklick auf
  „Pull“ für die anderen), Push (setzt Upstream beim ersten Push) mit Fortschrittsbalken und Abbrechen
- Force-Push mit Lease (`--force-with-lease --force-if-includes`): Rechtsklick auf „Push“ oder direkt aus der
  Fehlermeldung nach einem abgelehnten Push – überschreibt nur, wenn auf dem Remote niemand nachgelegt hat
- Tags pushen (einzeln oder alle) und Tags oder Branches auf dem Remote löschen (Rechtsklick)
- Im Editor öffnen (VS Code, Cursor, Zed, Sublime, JetBrains, Systemstandard oder eigener Befehl), Terminal im
  Repository öffnen, im Finder/Explorer zeigen – einstellbar unter Einstellungen → Werkzeuge
- Rechtsklick auf eine neue Datei → zu `.gitignore` hinzufügen (Datei, alle mit gleicher Endung oder Ordner)
- Code-Suche („Pickaxe“): wann kam ein Text in den Code oder flog raus (`git log -S`, als Regex `-G`)
- Bild-Diffs für PNG, JPG, GIF, WebP, SVG u. a.: nebeneinander, überblenden oder Differenz
- Signierte Commits: Signatur-Badge im Verlauf und in den Commit-Details; Signieren mit GPG oder SSH
  unter Einstellungen → Signieren einrichten
- Mehrfachauswahl im Verlauf (⌘/Strg-Klick, Shift-Klick): mehrere Commits cherry-picken, revertieren,
  aufeinanderfolgende zusammenfassen, gemeinsamen Diff ansehen
- Systembenachrichtigungen bei neuen Commits nach dem Auto-Fetch und bei fertiger CI, wenn Gitwerk im
  Hintergrund ist (abschaltbar)
- Git LFS: verfolgte Muster und Dateien in der Seitenleiste, „LFS-Dateien laden“, Rechtsklick → Endung mit LFS
  verfolgen, Hinweis wenn git-lfs fehlt
- Sprache Deutsch oder Englisch (Einstellungen → Allgemein, wirkt sofort; auch Menüs, Git-Meldungen und
  KI-Texte)
- Automatischer Fetch alle 5 Minuten im Hintergrund mit Hinweis auf neue Commits (Statusleiste: „⟳ Auto-Fetch“)
- Stashes: anlegen (alle, nur gestagte oder einzelne Dateien), Vorschau mit Dateiliste & Diff, anwenden, pop, Branch aus Stash erstellen, verwerfen
- Reflog-Ansicht (HEAD-Verlauf durchsuchen, auschecken, Branch erstellen, zurücksetzen)
- Visuelles `git bisect` mit Banner, Gut/Schlecht/Überspringen-Markierungen und Hervorhebung im Graph
- Patch-Export (`.patch` via `format-patch`) und -Import (`git apply` / `git am`)
- Repository-Verwaltung: öffnen, neu initialisieren (`git init`), klonen, Remotes verwalten, lokale `user.name`/`user.email`/Signier-Einstellungen
- Mehrere Repositories als Tabs in der Titelleiste (werden beim nächsten Start wieder geöffnet, jedes mit eigenem „Rückgängig“)
- Worktrees (anlegen, als Tab öffnen, entfernen) und Submodule (Status, initialisieren/aktualisieren) in der Seitenleiste
- Automatische Aktualisierung bei Dateiänderungen (chokidar)
- Menü Darstellung: Text größer / kleiner / Originalgröße (⌘+ / ⌘− / ⌘0)
- Erscheinungsbild Hell, Dunkel oder wie das System: im Menü Darstellung oder mit dem ◐-Knopf in der Statusleiste (wird gespeichert)

### Oberfläche

- **Titelleiste:** Repository und Branch als ein Element, beide mit Menü (Tabs wechseln, Ordner öffnen,
  Repository-Einstellungen bzw. Branch wechseln, PR); in der Mitte die Befehlsleiste (⌘K); **„⇅ Synchronisieren“**
  holt und pusht in einem Schritt (Fetch, dann Pull falls nötig, dann Push), ▾ daneben bietet Fetch, die
  Pull-Varianten, Push, Force-Push und Tags einzeln; der Avatar zeigt die Git-Identität
- **Seitenleiste:** Änderungen, Verlauf, Vergleichen und Zeitmaschine; Branches mit ↑/↓ gegenüber ihrem Upstream
  bzw. dem Alter des letzten Commits, Stashes mit Alter, unten der CI-Status von HEAD
- **Verlauf:** farbiger Graph, die Linie des ausgecheckten Branches ist hervorgehoben; **nicht committete Änderungen
  erscheinen als gestrichelter Punkt über HEAD** (Klick öffnet „Änderungen“); Filter „Alle Branches“,
  „Merges ausblenden“ und „Nur meine“; Tagestrenner („Heute“, „Gestern“, Wochentag), Initialen-Avatare je Autor,
  genaues Datum im Tooltip; Kompaktmodus für mehr Zeilen; in schmalen Fenstern nur Avatar statt Autor
- **Änderungen:** Häkchen zum Stagen, hinzugefügte / entfernte Zeilen je Datei, beim Überfahren einer Datei eine
  kurze Vorschau ihrer ersten Änderungen
- **Diff:** Syntax-Highlighting für die gängigen Sprachen (eigener kleiner Tokenizer, keine Abhängigkeit),
  Minimap am Rand zum Springen, nächste / vorige Änderung mit n / p oder ↑ / ↓ im Kopf, ausgeblendete Zeilen
  zwischen den Hunks per Klick aufklappen („⇕ Ganze Datei“)
- **Commit-Karte:** Branch und Anzahl gestagter Dateien, Zeichenzähler (Warnung ab 72), Schalter für Amend und
  Signieren, KI-Nachricht und Review als Symbole, ein breiter Knopf „Commit auf ‹Branch›“ (⌘↵)
- **Startseite:** zuletzt geöffnete Repositories mit Branch, geänderten Dateien, ↑/↓ und letztem Commit;
  einen Ordner auf das Fenster ziehen öffnet ihn
- **Statusleiste:** Branch, Abstand zum Remote, Auto-Fetch (Klick schaltet um); 🔔 sammelt alle Meldungen der
  Sitzung, ⚙ bündelt Einstellungen, Erscheinungsbild, Zeilenhöhe und Tastenkürzel; der Pfad öffnet den Ordner
- **Tastenkürzel:** `?` zeigt alle auf einen Blick
- **Leere Zustände** erklären den nächsten Schritt (nichts gestaged, sauberes Arbeitsverzeichnis mit Push-Knopf,
  kein Remote → „Remote hinzufügen…“, keine Treffer)
- **Akzentfarbe** (acht Farben) und Zeilenhöhe unter Einstellungen → Allgemein; auf macOS lassen Seitenleiste
  und Titelleiste den Schreibtisch durchscheinen (Vibrancy)
- kurze Animationen für Dialoge, Menüs und Hinweise, abgeschaltet bei „Bewegung reduzieren“

### Weiters

- **Rechtsklick auf Commits:** Branch auschecken, Commit auschecken (detached), Branch oder Tag hier
  erstellen, Cherry-Pick, Revert, aktuellen Branch hierher zurücksetzen (soft / mixed / hard), SHA oder
  Nachricht kopieren
- **Rechtsklick auf Branches und Tags:** auschecken, mergen, rebasen, neuer Branch von hier, umbenennen,
  löschen, Name kopieren
- **Drag & Drop:** Branch (Seitenleiste oder Label im Graph) auf einen anderen Branch ziehen → mergen oder rebasen
- **Hunks und einzelne Zeilen** im Diff stagen, unstagen oder verwerfen (Zeilen anklicken, Shift-Klick für Bereiche)
- **Rückgängig** (Button oder ⌘/Strg + Z): Commit, Amend, Checkout, Branch/Tag anlegen, löschen, umbenennen,
  Merge, Rebase, Cherry-Pick, Revert und Reset. Nur solange HEAD seitdem unverändert ist; der Verlauf
  gilt für die laufende Sitzung.
- **Konflikte:** Banner bei laufendem Merge, Rebase, Cherry-Pick oder Revert mit „Abbrechen“ und „Fortsetzen“;
  Konflikt-Editor je Datei (unsere / deren / beide pro Konfliktblock) oder ganze Datei übernehmen.
  - *Warum kollidiert das?* Je Block steht die Art des Konflikts („beide haben diese Zeilen geändert“,
    „an derselben Stelle eingefügt“, „eine Seite hat gelöscht“), dazu die Commits jeder Seite (Hover zeigt
    die ganze Nachricht) und auf Wunsch die Merge-Base des Blocks („◆ Basis zeigen“, berechnet mit
    `git merge-file --zdiff3`, auch ohne `merge.conflictStyle=diff3`). Hat eine Seite gelöscht, stehen dort
    die Commits, die die Datei geändert haben.
  - *Prüfen vor dem Speichern:* Bevor eine Datei als gelöst markiert wird, prüft Gitwerk das Ergebnis
    (`src/shared/mergecheck.ts`): übrige Konfliktmarker, JSON, das nicht mehr parst oder doppelte Schlüssel
    hat, doppelte Imports, zweimal deklarierte Funktionen/Klassen/Konstanten (typisch nach „Beide“) und
    Klammern, die nicht mehr aufgehen. Verglichen wird mit beiden Seiten, Eigenheiten der Datei von vorher
    zählen also nicht. Bei Funden: „Zurück zum Bearbeiten“ oder „Trotzdem speichern“.
  - *Projekt prüfen:* Sind alle Konflikte gelöst, bietet das Cockpit „▶ Prüfen“ an: das Skript `typecheck`,
    `check` oder `lint` aus `package.json` (mit npm, pnpm, yarn oder bun je nach Lockfile), sonst
    `cargo check` bzw. `go build ./...`. Eigener Befehl: `git config gitwerk.mergeCheck "make test"`.
    Bei Fehlern zeigt Gitwerk die Ausgabe; fortsetzen kann man trotzdem.
  - *Lösungen merken (git rerere):* In den Einstellungen unter „Git-Identität → Konflikte“ oder mit
    „↻ Lösungen merken“ im Cockpit (setzt `rerere.enabled` global). Git merkt sich dann jede Lösung und
    wendet sie beim nächsten gleichen Konflikt selbst an, etwa bei wiederholten Rebases. Solche Dateien
    tragen im Cockpit ein ↻ und werden zum Prüfen angezeigt; „Verwerfen“ holt die Konfliktmarker zurück und
    vergisst die gemerkte Lösung (`git rerere forget`).
- **Fehlersuche mit Bisect:** Rechtsklick auf einen Commit → „Hier ist der Fehler“ bzw. „Hier war noch alles
  gut“. Gitwerk checkt die Kandidaten aus; mit „✓ Gut“ / „✕ Schlecht“ / „Überspringen“ in der Leiste über dem
  Verlauf wird eingegrenzt, bis der erste schlechte Commit markiert ist

### Schneller bedienen

- **Befehlspalette** (⌘/Strg + K): alle Aktionen, Branches, Tags, Commits, Dateien und Tabs durchsuchen
- **Tastatur:** ↑/↓ oder j/k im Verlauf bzw. in der Dateiliste, Enter öffnet die erste Datei eines Commits,
  S staged oder unstaged die ausgewählte Datei, Esc schließt Diff und Ansichten

### Interaktiver Rebase

Rechtsklick auf einen Commit des aktuellen Branches → „Interaktiv rebasen ab hier…“. Commits per Drag & Drop
(oder ↑/↓) umsortieren und je Commit wählen: behalten, umbenennen, zusammenfassen (squash), fixup oder löschen.
Uncommittete Änderungen werden dabei beiseitegelegt und wiederhergestellt. Konflikte laufen über das
Konflikt-Banner; „Rückgängig“ stellt den alten Stand wieder her.

### GitHub

Bei einem GitHub-Remote zeigt Gitwerk offene Pull Requests in der Seitenleiste, den PR des aktuellen
Branches (oder „PR erstellen“) und den CI-Status von HEAD in der Titelleiste sowie den CI-Status des
ausgewählten Commits. Anmeldung: ein über die Befehlspalette gespeicherter Token (verschlüsselt per
`safeStorage`), sonst `gh auth token` der GitHub CLI, sonst ohne Anmeldung (nur öffentliche Repositories,
niedriges Anfragelimit).

„⇄ PR erstellen“ öffnet einen Dialog mit Ziel-Branch, Titel, Beschreibung (auf Wunsch von Claude aus den
Commits geschrieben) und Entwurf-Option. Gitwerk pusht den Branch vorher, falls nötig, und legt den Pull
Request über die GitHub-API an (Token oder `gh auth login` nötig); „Im Browser erstellen…“ geht weiterhin.

### Lokale Checks

„✓ Checks“ in der Titelleiste (oder „Lokale Checks ausführen“ in der Befehlspalette) führt Tests und Builds
auf dem eigenen Rechner aus statt in GitHub Actions. Die Kommandos stehen pro Repository in
`.gitwerk/checks.json`:

```json
{ "checks": [{ "name": "typecheck", "run": "npm run typecheck" }, { "name": "test", "run": "npm test" }] }
```

Ohne Datei schlägt Gitwerk die `run:`-Schritte aus `.github/workflows/*.yml` vor (Actions mit `uses:` werden
nicht ausgeführt). Die Checks laufen nacheinander in einem temporären Worktree am aktuellen Commit
(`git worktree add --detach`), das Arbeitsverzeichnis bleibt unberührt; der erste Fehler beendet den Lauf.
Mit einem GitHub-Remote und Token meldet Gitwerk das Ergebnis als Commit-Status `gitwerk/local`
(pending → success/failure), der Pull Request zeigt dann einen grünen oder roten Haken. Ist der Commit noch
nicht auf GitHub, wird das Ergebnis nach dem nächsten Push gemeldet. In den Einstellungen lassen sich die
Checks vor jedem Push ausführen; schlägt einer fehl, fragt Gitwerk, ob trotzdem gepusht werden soll.

### KI-Commit-Nachrichten

„✨ KI-Nachricht“ in der Commit-Box lässt Claude (Claude Opus 5.5 über die Anthropic API) Zusammenfassung
und Beschreibung aus den gestagten Änderungen schreiben – bei Amend inklusive des letzten Commits. Sprache
und Stil richten sich nach den letzten Commits des Repositorys. Dafür werden der gestagte Diff, die
Dateiübersicht, der Branch-Name und die letzten Commit-Betreffs an die Anthropic API gesendet; sehr große
Diffs werden gekürzt (Hinweis in der App).

Den API-Schlüssel legt man über ⚙ neben dem Button fest; er wird mit Electrons `safeStorage`
verschlüsselt gespeichert (macOS: Schlüssel im Schlüsselbund). Ohne gespeicherten Schlüssel wird `ANTHROPIC_API_KEY` bzw. ein `ant auth login`-Profil verwendet.

Weitere KI-Funktionen mit demselben Schlüssel:

- **In Commits aufteilen** (über der Dateiliste): Claude gruppiert alle Änderungen (Hunks und Dateien) zu
  mehreren sinnvollen Commits. Der Vorschlag lässt sich bearbeiten; „Rückgängig“ nimmt alle zurück.
- **KI-Vorschlag im Konflikt-Editor:** Claude schreibt eine zusammengeführte Fassung der Datei, die man vor
  dem Übernehmen prüft und bearbeitet.
- **Zusammenfassen:** Rechtsklick auf einen Commit („seit hier“) oder einen Branch (gegenüber main/master)
  liefert einen Markdown-Text, z. B. für die Beschreibung eines Pull Requests.
- **🔍 Review** vor dem Commit (Commit-Box) oder vor dem Push (Rechtsklick auf „Push“): Claude sucht nach
  Fehlern, vergessenen Debug-Ausgaben und Secrets; Funde lassen sich im Diff anspringen. Eine lokale Prüfung
  auf Secrets läuft immer, auch ohne API-Schlüssel.
- **Was ist hier passiert?** Rechtsklick auf einen Commit oder ✨ an einer Blame-Zeile: Claude erklärt anhand
  von Commit, Diff und Pull Request, warum der Code so ist.
- **✨ Erklären** bei unbekannten Git-Fehlern: Claude erklärt die Meldung und nennt die Schritte zur Lösung.

Dafür werden die jeweiligen Diffs, Dateinamen und Commit-Nachrichten an die Anthropic API gesendet.

## Tests und Releases

```bash
npm test             # Git-Schicht gegen temporäre Repositories, Diff- und Patch-Helfer (node --test)
npm run test:e2e     # baut die App und klickt sie mit Playwright durch (Ende-zu-Ende-Tests in e2e/)
```

Die Ende-zu-Ende-Tests starten die gebaute Electron-App über Playwright (`_electron.launch`) und decken
Repository öffnen, Tabs (inkl. Wiederherstellen nach Neustart), Stagen/Unstagen, Zeilen-Staging (auch in
neuen Dateien), Commit, Rückgängig, Branches, Drag & Drop (Merge-Menü, Cherry-pick), Zeitmaschine und
Befehlspalette ab. Jeder Test arbeitet mit Wegwerf-Repositories aus `git init` in einem Temp-Ordner, einer
eigenen Git-Konfiguration (`GIT_CONFIG_GLOBAL`) und einem eigenen Einstellungsordner (`GITWERK_USER_DATA`) –
echte Repositories, Tabs und die Liste zuletzt geöffneter Repositories bleiben unberührt. Native Dialoge
(Ordner wählen, Bestätigungen) beantworten die Tests im Main-Prozess; KI-Funktionen werden nicht aufgerufen.

Das Fenster erscheint, ohne den Fokus zu nehmen; mit `GITWERK_E2E_SHOW=1` wird es normal gezeigt,
mit `GITWERK_E2E_KEEP=1` bleiben die Temp-Repositories zum Nachsehen liegen. Einzelne Tests:
`npx playwright test e2e/tabs.spec.ts` (nach `npm run build`). Bei Fehlern liegen Screenshots in
`test-results/`.

Ein Tag wie `v0.3.0` startet `.github/workflows/release.yml`: Installer für macOS, Windows und Linux werden
gebaut und als GitHub-Release veröffentlicht. Die App sucht dort nach Updates (electron-updater) und
installiert sie beim Beenden. Für signierte, notarisierte macOS-Builds braucht das Repository die Secrets
`MAC_CERTS` (Developer-ID-Zertifikat als Base64-.p12), `MAC_CERTS_PASSWORD`, `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD` und `APPLE_TEAM_ID`; ohne sie entstehen unsignierte Builds, die sich nicht
automatisch aktualisieren.

### Lokal signieren (macOS)

`npm run dist` (und damit `npm run install:mac`) signiert unter macOS mit dem Zertifikat
„Apple Development“ aus dem Schlüsselbund (`scripts/dist.mjs`). So trägt die App eine Team ID, und die
Hardened Runtime lädt das ebenso signierte Electron Framework – ohne die Ausnahme
`disable-library-validation`. Fehlt das Zertifikat, bricht der Build mit einem Hinweis ab, statt ein
anderes Zertifikat zu nehmen; anlegen lässt es sich in Xcode unter Settings → Accounts → Manage
Certificates. Ein anderes Zertifikat wählt `CSC_NAME` (Teil des Namens genügt), z. B.
`CSC_NAME="Developer ID Application" npm run dist`. Notarisiert wird lokal nicht (`mac.notarize=false`),
das übernimmt `npm run release` in der CI mit Developer ID. Prüfen:

```bash
codesign -dvvv dist/mac-arm64/Gitwerk.app 2>&1 | grep TeamIdentifier
codesign --verify --deep --strict dist/mac-arm64/Gitwerk.app
```

Mit „Apple Development“ signierte Builds laufen nur auf diesem Mac (bzw. registrierten Geräten); zum
Weitergeben braucht es Developer ID und Notarisierung.

### Update-Kanäle: Stabil und Beta

In den Einstellungen unter „Allgemein → Updates“ wählt man den Kanal; er steht als `updateChannel` in
`settings.json` im Einstellungsordner. „Jetzt nach Updates suchen“ prüft sofort und meldet das Ergebnis.

- **Stabil** (Standard): nur reguläre GitHub-Releases von `kochse/gitwerk`.
- **Beta**: zusätzlich Prereleases (`autoUpdater.allowPrerelease`).

Eine Beta veröffentlichen: Version mit Vorabkennung setzen (z. B. `0.3.0-beta.1` in `package.json`) und
den Tag `v0.3.0-beta.1` pushen. electron-builder legt dann einen Release-Entwurf mit `beta-mac.yml` an;
auf GitHub beim Veröffentlichen „Set as a pre-release“ ankreuzen (oder in der CI `EP_PRE_RELEASE=true`
setzen). Stabile Versionen (`v0.3.0`) werden als normales Release veröffentlicht und erreichen beide Kanäle.
`npm run dev` sucht nicht nach Updates. Ein lokal mit „Apple Development“ signierter Build findet zwar
Updates, kann sich aber nicht durch einen mit Developer ID signierten Release ersetzen, weil die
Signaturen nicht zusammenpassen; er wird mit `npm run install:mac` aktualisiert.

## Aufbau

- `src/main/git.ts` – alle Git-Befehle über simple-git (nur im Hauptprozess)
- `src/main/index.ts` – Fenster, Menü, IPC-Handler, Undo, Dateiüberwachung
- `src/main/ai.ts` – KI-Funktionen über das Anthropic-SDK, API-Schlüssel verschlüsselt per `safeStorage`
- `src/main/github.ts` – Pull Requests und CI-Status über die GitHub-API
- `src/main/tools.ts` – Editor, Terminal und Dateimanager starten
- `src/renderer/src/highlight.ts` – Syntax-Highlighting für Diffs (zeilenweise, mit Wort-Diff kombiniert)
- `src/shared/patch.ts` – Diffs in Dateien und Hunks zerlegen (für die KI-Aufteilung)
- `src/shared/i18n.ts`, `src/shared/i18n-en.ts` – Übersetzung: `tr('deutscher Text', { platzhalter })`, englische
  Texte in einer Tabelle mit dem deutschen Text als Schlüssel; ein Test prüft, dass keiner fehlt
- `src/preload/index.ts` – stellt der Oberfläche `window.gitwerk` bereit (contextIsolation, Sandbox)
- `src/shared/rpc.ts` – IPC-Kanäle und Brücke zwischen Hauptprozess und Oberfläche
- `src/renderer/src/api.ts` – Git-API der Oberfläche auf Basis von `window.gitwerk`
- `src/renderer/` – Svelte-Oberfläche (Graph-Layout in `graph.ts`, Diff-Parser und Teil-Patches in `diff.ts`,
  Konfliktmarker in `conflict.ts`)
- `electron.vite.config.ts`, `package.json` (`build`) – Build- und Paket-Konfiguration
