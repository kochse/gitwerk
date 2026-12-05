# Gitwerk

Ein Git-Client für macOS, Windows und Linux, der Git sichtbar macht, statt es zu verstecken: Commit-Graph,
Diffs bis auf die Zeile, ein Merge-Editor, der erklärt, warum etwas kollidiert, und ein Sicherheitsnetz für
riskante Aktionen. Dazu Claude für Commit-Nachrichten, Reviews und Konflikte, und Claude Code für Aufgaben,
die im Hintergrund laufen dürfen.

![Gitwerk: Verlauf mit Commit-Graph, Branches und Commit-Details](docs/screenshots/verlauf.png)

- **Verlauf und Diffs:** farbiger Graph aller Branches, Suche bis in den Code, Diffs mit Syntax-Highlighting,
  Wort-Diff und verschobenen Blöcken; Hunks und einzelne Zeilen stagen
- **Konflikte lösen:** Merge-Cockpit über alle Dateien, Blöcke mit Herkunft und Merge-Base, triviale Konflikte
  auf einen Klick, Prüfung vor dem Speichern, gemerkte Lösungen mit `git rerere`
- **Nichts geht verloren:** Rückgängig für fast jede Aktion, automatische Snapshots vor riskanten Schritten,
  Zeitmaschine für gelöschte Branches
- **GitHub:** Pull Requests anlegen und reviewen, CI-Status, Checks lokal statt in GitHub Actions
- **Claude:** Commit-Nachrichten, Aufteilen in Commits, Reviews, Erklärungen; Claude Code für `/ship`, das
  Betreuen von Pull Requests und das Lösen aller Konflikte

## Installieren

Fertige Installer liegen bei den [GitHub-Releases](https://github.com/kochse/gitwerk/releases). Die App
aktualisiert sich von dort selbst (Einstellungen → Allgemein → Updates, Kanal „Stabil“ oder „Beta“).

Selbst bauen: Node.js 22 oder neuer und Git, dann

```bash
npm install
npm run install:mac    # macOS: baut Gitwerk und ersetzt die App in /Applications
npm run dist           # alle Systeme: Installer nach dist/, ohne Upload
```

## Funktionen

### Verlauf und Commits

- Verlauf aller Branches mit Commit-Graph (virtualisiert, bis 5000 Commits); die Linie des ausgecheckten
  Branches ist hervorgehoben, **nicht committete Änderungen erscheinen als gestrichelter Punkt über HEAD**
- Filter „Alle Branches“, „Merges ausblenden“, „Nur meine“; Tagestrenner, Initialen-Avatare, Kompaktmodus
- Suche nach Nachricht, Autor, Ref und SHA, dazu **Code-Suche** („Pickaxe“): wann kam ein Text in den Code
  oder flog raus (`git log -S`, als Regex `-G`)
- Commit-Details mit Dateiliste, Signatur-Status und Diff je Datei
- **Neu seit deinem letzten Blick:** Gitwerk merkt sich, was du zuletzt gesehen hast, und zeigt neue Commits
  nach Autor und Branch – auf Wunsch von Claude zusammengefasst
- Rechtsklick auf Commits: auschecken, Branch oder Tag erstellen, Cherry-Pick, Revert, zurücksetzen
  (soft / mixed / hard), interaktiv rebasen, SHA oder Nachricht kopieren
- Mehrfachauswahl (⌘/Strg-Klick, Shift-Klick): mehrere Commits cherry-picken, revertieren, zusammenfassen,
  gemeinsamen Diff ansehen
- Datei-Historie (folgt Umbenennungen), Blame auch für ältere Stände, einzelne Dateien wiederherstellen
- Zwei beliebige Commits, Branches oder Tags vergleichen: Rechtsklick → „Für Vergleich merken“, dann am
  anderen „Vergleichen mit …“ (`A..B` direkt oder `A...B` über die Merge-Base)
- **Interaktiver Rebase:** Commits per Drag & Drop umsortieren und je Commit behalten, umbenennen,
  zusammenfassen (squash), fixup oder löschen; uncommittete Änderungen werden beiseitegelegt
- **Bisect:** „Hier ist der Fehler“ / „Hier war noch alles gut“ per Rechtsklick, dann mit Gut / Schlecht /
  Überspringen eingrenzen, bis der erste schlechte Commit markiert ist

### Änderungen, Diffs und Commit

![Diff im dunklen Erscheinungsbild mit Wort-Diff und gestagten Änderungen](docs/screenshots/diff.png)

- Häkchen zum Stagen, hinzugefügte / entfernte Zeilen je Datei, kurze Vorschau beim Überfahren
- **Hunks und einzelne Zeilen** stagen, unstagen oder verwerfen (Zeilen anklicken, Shift-Klick für Bereiche),
  auch in neuen Dateien
- Diff untereinander oder nebeneinander, geänderte Wörter hervorgehoben, **verschobene Code-Blöcke** als
  solche erkannt, Syntax-Highlighting, Minimap, ausgeblendete Zeilen aufklappen, Schriftgröße per A− / A+
- Bild-Diffs für PNG, JPG, GIF, WebP, SVG u. a.: nebeneinander, überblenden oder Differenz
- **Buckets:** Änderungen in Entwurfs-Gruppen sortieren (z. B. Bugfix, Refactor) und getrennt committen oder
  als eigenen Branch abspalten
- Commit-Karte mit Zeichenzähler, Amend, Signieren (GPG, SSH oder X.509), ⌘/Strg + Enter
- **Commit-Konvention pro Repository:** Conventional Commits oder ein eigenes Muster mit erlaubten Typen und
  Hilfetext; Gitwerk prüft die Nachricht vor dem Commit (gespeichert in `.git/config`), Commit-Vorlage aus
  `commit.template`
- Stashes: anlegen (alle, nur gestagte oder einzelne Dateien), Vorschau, anwenden, pop, Branch daraus
- `.gitignore`-Helfer per Rechtsklick (Datei, gleiche Endung oder Ordner), Patch-Export und -Import

### Branches, Remotes und Synchronisieren

- **„⇅ Synchronisieren“** holt und pusht in einem Schritt (Fetch, Pull falls nötig, Push); ▾ daneben bietet
  Fetch, Pull nur Fast-Forward / mit Rebase / mit Merge, Push, Force-Push und Tags einzeln
- Force-Push mit Lease (`--force-with-lease --force-if-includes`) – überschreibt nur, wenn auf dem Remote
  niemand nachgelegt hat; direkt aus der Fehlermeldung nach einem abgelehnten Push
- Branches erstellen, auschecken (auch Remote-Branches), umbenennen, löschen (lokal und auf dem Remote),
  mergen (Standard, `--no-ff`, `--squash`) und rebasen – auch per **Drag & Drop** eines Branches auf einen
  anderen
- **Konflikt-Vorschau:** Vor Merge, Rebase oder Cherry-Pick zeigt Gitwerk, welche Dateien kollidieren würden,
  ohne etwas anzufassen (`git merge-tree`, Git 2.38+); Rechtsklick auf einen Branch → „Konflikte mit
  aktuellem Branch prüfen“
- **Stacked Branches:** aufeinander aufbauende Branches erkennen, mit einem Klick restacken und gemeinsam
  per Force-Push mit Lease pushen
- Automatischer Fetch im Hintergrund mit Hinweis auf neue Commits, Systembenachrichtigungen bei neuen Commits
  und fertiger CI
- Tags pushen und auf dem Remote löschen, Remotes verwalten, Git LFS (Muster, Dateien, „LFS-Dateien laden“)

### Konflikte lösen

![Merge-Editor: Konfliktblock mit Art des Konflikts, Commits beider Seiten und Merge-Base](docs/screenshots/merge.png)

Läuft ein Merge, Rebase, Cherry-Pick oder Revert, erscheint das **Merge-Cockpit** über dem Verlauf: alle
Dateien mit offenen Blöcken, Fortschritt (beim Rebase auch Commit n von m), „Abbrechen“ und „Fortsetzen“.
Die Merge-Commit-Nachricht nennt am Ende, wie jede Datei gelöst wurde.

- **Blöcke einzeln lösen:** unsere, deren, beide oder selbst bearbeiten – mit Tasten 1 · 2 · 3 · e, n / p
  springt zum nächsten Block, Enter speichert und öffnet die nächste Datei; daneben eine 3-Wege-Ansicht
- **Warum kollidiert das?** Je Block steht, was passiert ist („beide haben diese Zeilen geändert“, „an
  derselben Stelle eingefügt“, „eine Seite hat gelöscht“), welche Commits jede Seite geändert haben (mit
  PR-Nummer, die ganze Nachricht im Tooltip) und auf Wunsch die **Merge-Base des Blocks** – berechnet mit
  `git merge-file --zdiff3`, auch ohne `merge.conflictStyle=diff3`
- **Triviale Konflikte** (gleiche Änderung, nur Leerraum, nur Imports) auf einen Klick, für alle Dateien
- **Prüfen vor dem Speichern:** übrige Konfliktmarker, JSON, das nicht mehr parst oder doppelte Schlüssel hat,
  doppelte Imports, zweimal deklarierte Funktionen oder Konstanten (typisch nach „Beide“) und Klammern, die
  nicht mehr aufgehen – verglichen mit beiden Seiten, Eigenheiten der Datei von vorher zählen nicht
- **Projekt prüfen:** Sind alle Konflikte gelöst, führt „▶ Prüfen“ das Skript `typecheck`, `check` oder `lint`
  aus `package.json` aus (npm, pnpm, yarn oder bun je nach Lockfile), sonst `cargo check` bzw.
  `go build ./...`; eigener Befehl mit `git config gitwerk.mergeCheck "make test"`
- **Lösungen merken (git rerere):** Git merkt sich jede Lösung und wendet sie beim nächsten gleichen Konflikt
  selbst an, etwa bei wiederholten Rebases. Einschalten in den Einstellungen (Git-Identität → Konflikte) oder
  mit „↻ Lösungen merken“ im Cockpit. Solche Dateien tragen ein ↻ und werden zum Prüfen gezeigt; „Verwerfen“
  vergisst die gemerkte Lösung
- **Lockfiles** (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `Cargo.lock` …) neu erzeugen statt von
  Hand mergen
- **Mit Claude:** ein Block erklärt und zusammengeführt, ein Vorschlag für die ganze Datei, oder Claude Code
  löst alle Konflikte – committet aber nichts und setzt nichts fort, du prüfst jede Datei

### Rückgängig und Sicherheitsnetz

- **Rückgängig** (⌘/Strg + Z): Commit, Amend, Checkout, Branch/Tag anlegen, löschen, umbenennen, Merge,
  Rebase, Cherry-Pick, Revert und Reset – solange HEAD seitdem unverändert ist
- **Sicherheitsnetz:** Vor Commit, Reset, Rebase, Merge oder Verwerfen legt Gitwerk einen Snapshot an, samt
  uncommitteter Änderungen; er übersteht Neustarts und lässt sich wiederherstellen
- **Zeitmaschine (Reflog):** verlorene Commits und gelöschte Branches finden und zurückholen

Zeitmaschine, Sicherheitsnetz und Stacked Branches öffnet die Befehlspalette (⌘/Strg + K).

### GitHub und Pull Requests

Bei einem GitHub-Remote zeigt Gitwerk offene Pull Requests in der Seitenleiste, den PR des aktuellen Branches
und den CI-Status von HEAD sowie des ausgewählten Commits.

- **Pull Request erstellen:** Ziel-Branch, Titel, Beschreibung (auf Wunsch von Claude aus den Commits
  geschrieben), Entwurf; Gitwerk pusht vorher, falls nötig
- **Review-Cockpit:** Diff je Datei, Dateien als geprüft markieren, Inline-Kommentare, Kommentieren,
  Genehmigen oder Änderungen anfordern, Logs fehlgeschlagener CI-Checks
- Anmeldung: ein in Gitwerk gespeicherter Token (verschlüsselt per `safeStorage`), sonst `gh auth token` der
  GitHub CLI, sonst ohne Anmeldung (nur öffentliche Repositories)

### Lokale Checks

„✓ Checks“ in der Titelleiste führt Tests und Builds auf dem eigenen Rechner aus statt in GitHub Actions. Die
Kommandos stehen pro Repository in `.gitwerk/checks.json`:

```json
{
  "checks": [
    { "name": "typecheck", "run": "npm run typecheck" },
    { "name": "test", "run": "npm test" }
  ]
}
```

Ohne Datei schlägt Gitwerk die `run:`-Schritte aus `.github/workflows/*.yml` vor (Actions mit `uses:` werden
nicht ausgeführt). Die Checks laufen nacheinander in einem temporären Worktree am aktuellen Commit, das
Arbeitsverzeichnis bleibt unberührt; der erste Fehler beendet den Lauf. Mit GitHub-Remote und Token meldet
Gitwerk das Ergebnis als Commit-Status `gitwerk/local`, der Pull Request zeigt dann einen grünen oder roten
Haken (ist der Commit noch nicht auf GitHub, nach dem nächsten Push). In den Einstellungen lassen sich die
Checks vor jedem Push ausführen.

### Claude

„✨ KI-Nachricht“ in der Commit-Karte lässt Claude (Claude Opus 5.5 über die Anthropic API) Zusammenfassung und
Beschreibung aus den gestagten Änderungen schreiben, in Sprache und Stil der letzten Commits. Mit demselben
API-Schlüssel:

- **In Commits aufteilen:** Claude gruppiert alle Änderungen (Hunks und Dateien) zu sinnvollen Commits; der
  Vorschlag lässt sich bearbeiten, „Rückgängig“ nimmt alle zurück
- **🔍 Review** vor dem Commit oder vor dem Push: Fehler, vergessene Debug-Ausgaben und Secrets, Funde im Diff
  anspringbar; eine lokale Secret-Prüfung läuft immer, auch ohne Schlüssel
- **Was ist hier passiert?** Rechtsklick auf einen Commit oder ✨ an einer Blame-Zeile: Claude erklärt anhand
  von Commit, Diff und Pull Request, warum der Code so ist
- **Zusammenfassen:** seit einem Commit oder für einen Branch, als Markdown, z. B. für einen Pull Request
- **Konflikte:** einen Block erklären und zusammenführen oder die ganze Datei
- **✨ Erklären** bei unbekannten Git-Fehlern

Den API-Schlüssel legt man in den Einstellungen unter „KI“ fest; er wird mit Electrons `safeStorage`
verschlüsselt gespeichert (macOS: Schlüsselbund). Ohne gespeicherten Schlüssel gilt `ANTHROPIC_API_KEY` bzw.
ein `ant auth login`-Profil. Gesendet werden die jeweiligen Diffs, Dateinamen und Commit-Nachrichten; sehr
große Diffs werden gekürzt (Hinweis in der App).

### Claude Code im Hintergrund

Ist [Claude Code](https://claude.com/claude-code) installiert, startet Gitwerk Läufe mit `claude -p` und zeigt
ihren Verlauf live:

- **Ship (`/ship`):** committen, pushen, Pull Request anlegen und betreuen
- **Pull Request betreuen (`/steward`):** CI-Fehler, Konflikte und Review-Kommentare, bis der PR gemerged
  oder geschlossen ist
- **CI reparieren:** einen fehlgeschlagenen Check beheben
- **Alle Konflikte lösen** im Merge-Cockpit

Läufe arbeiten im Auto-Modus (Routinebefehle ohne Rückfrage, riskante blockiert, deine Claude-Code-Regeln
gelten), laufen im Hintergrund weiter, werden nach einem Neustart angezeigt und lassen sich fortsetzen – mit
einer Nachricht oder im Terminal (`claude --resume`).

### Mehrere Repositories und Worktrees

- Repositories als **Tabs** in der Titelleiste, beim nächsten Start wieder geöffnet, jedes mit eigenem
  „Rückgängig“; Startseite mit zuletzt geöffneten Repositories, ein Ordner aufs Fenster gezogen öffnet ihn
- **Worktrees** anlegen, als Tab öffnen, entfernen; die Worktree-Übersicht zeigt den Stand aller Arbeitsordner
  (Branch, Änderungen, ↑/↓, laufende `/ship`-Läufe) – praktisch für parallele Claude-Sessions
- Submodule (Status, initialisieren / aktualisieren), Repository klonen oder neu anlegen

### Bedienung

- **Befehlspalette** (⌘/Strg + K): alle Aktionen, Branches, Tags, Commits, Dateien und Tabs
- **Tastatur:** ↑/↓ oder j/k in Verlauf und Dateiliste, S staged / unstaged, Esc schließt; `?` zeigt alle
  Kürzel
- **Im Editor öffnen** (VS Code, Cursor, Zed, Sublime, JetBrains, eigener Befehl), Terminal im Repository,
  im Finder / Explorer zeigen
- Erscheinungsbild Hell, Dunkel oder wie das System, acht Akzentfarben, zwei Zeilenhöhen, Textgröße
  (⌘+ / ⌘− / ⌘0); auf macOS lassen Seiten- und Titelleiste den Schreibtisch durchscheinen
- Deutsch oder Englisch, wirkt sofort – auch Menüs, Git-Meldungen und KI-Texte
- Leere Zustände erklären den nächsten Schritt; 🔔 in der Statusleiste sammelt alle Meldungen der Sitzung

## Entwicklung

Gitwerk ist eine [Electron](https://www.electronjs.org)-App: Node im Hauptprozess, Svelte 5 + Vite in der
Oberfläche (gebaut mit electron-vite), Git über simple-git.

```bash
npm install          # Abhängigkeiten (Electron lädt sein Binary beim ersten Start)
npm run dev          # starten, Änderungen an der Oberfläche laden sofort neu
npm run typecheck    # TypeScript und Svelte prüfen (svelte-check)
npm run lint         # Oxlint: Fehler im Code finden
npm run format       # Oxfmt: Code formatieren, außer .svelte (prüfen: npm run format:check)
npm run build        # Haupt-, Preload- und Oberflächen-Code nach out/
npm run dist         # fertige App lokal bauen, ohne Upload
```

Ein Repository lässt sich beim Start übergeben: `GITWERK_OPEN=/pfad/zum/repo npm run dev`.

### Tests

```bash
npm test             # Git-Schicht gegen temporäre Repositories, Konflikt-, Diff- und Patch-Helfer (node --test)
npm run test:e2e     # baut die App und klickt sie mit Playwright durch (e2e/)
```

Die Ende-zu-Ende-Tests starten die gebaute App über Playwright (`_electron.launch`). Jeder Test arbeitet mit
Wegwerf-Repositories in einem Temp-Ordner, einer eigenen Git-Konfiguration (`GIT_CONFIG_GLOBAL`) und einem
eigenen Einstellungsordner (`GITWERK_USER_DATA`) – echte Repositories und Einstellungen bleiben unberührt.
Native Dialoge beantworten die Tests im Hauptprozess; KI-Funktionen werden nicht aufgerufen, Claude Code wird
durch ein Skript ersetzt.

Das Fenster erscheint, ohne den Fokus zu nehmen; `GITWERK_E2E_SHOW=1` zeigt es normal, `GITWERK_E2E_KEEP=1`
lässt die Temp-Repositories liegen. Einzelne Tests: `npx playwright test e2e/tabs.spec.ts` (nach
`npm run build`). Bei Fehlern liegen Screenshots in `test-results/`.

Die Screenshots dieser README entstehen aus einem Demo-Repository:

```bash
npm run build && GITWERK_SCREENSHOTS=1 npx playwright test e2e/screenshots.spec.ts
```

### Releases und Updates

Ein Tag wie `v0.3.0` startet `.github/workflows/release.yml`: Installer für macOS, Windows und Linux werden
gebaut und als GitHub-Release veröffentlicht. Die App sucht dort nach Updates (electron-updater) und
installiert sie beim Beenden. Für signierte, notarisierte macOS-Builds braucht das Repository die Secrets
`MAC_CERTS` (Developer-ID-Zertifikat als Base64-.p12), `MAC_CERTS_PASSWORD`, `APPLE_ID`,
`APPLE_APP_SPECIFIC_PASSWORD` und `APPLE_TEAM_ID`; ohne sie entstehen unsignierte Builds, die sich nicht
automatisch aktualisieren.

**Update-Kanäle:** In den Einstellungen unter „Allgemein → Updates“ wählt man „Stabil“ (nur reguläre
Releases) oder „Beta“ (zusätzlich Prereleases, `autoUpdater.allowPrerelease`); gespeichert als
`updateChannel` in `settings.json`. Eine Beta veröffentlichen: Version mit Vorabkennung setzen (z. B.
`0.3.0-beta.1`) und den Tag `v0.3.0-beta.1` pushen; electron-builder legt einen Release-Entwurf mit
`beta-mac.yml` an, auf GitHub beim Veröffentlichen „Set as a pre-release“ ankreuzen (oder in der CI
`EP_PRE_RELEASE=true` setzen). Stabile Versionen erreichen beide Kanäle. `npm run dev` sucht nicht nach
Updates.

**Lokal signieren (macOS):** `npm run dist` und `npm run install:mac` signieren mit dem Zertifikat
„Apple Development“ aus dem Schlüsselbund (`scripts/dist.mjs`). So trägt die App eine Team ID, und die
Hardened Runtime lädt das ebenso signierte Electron Framework – ohne die Ausnahme
`disable-library-validation`. Fehlt das Zertifikat, bricht der Build mit einem Hinweis ab; anlegen lässt es
sich in Xcode unter Settings → Accounts → Manage Certificates. Ein anderes Zertifikat wählt `CSC_NAME` (Teil
des Namens genügt). Notarisiert wird lokal nicht, das übernimmt `npm run release` in der CI mit Developer ID.
Solche Builds laufen nur auf diesem Mac und können sich nicht durch einen mit Developer ID signierten Release
ersetzen; sie werden mit `npm run install:mac` aktualisiert.

```bash
codesign -dvvv dist/mac-arm64/Gitwerk.app 2>&1 | grep TeamIdentifier
codesign --verify --deep --strict dist/mac-arm64/Gitwerk.app
```

### Aufbau

- `src/main/git.ts` – alle Git-Befehle über simple-git (nur im Hauptprozess)
- `src/main/index.ts` – Fenster, Menü, IPC-Handler, Undo, Dateiüberwachung, Updates
- `src/main/ai.ts` – KI-Funktionen über das Anthropic-SDK, API-Schlüssel verschlüsselt per `safeStorage`
- `src/main/ship.ts` – Claude-Code-Läufe (`claude -p`, Stream-JSON)
- `src/main/github.ts` – Pull Requests, Reviews und CI-Status über die GitHub-API
- `src/main/localChecks.ts` – lokale Checks im temporären Worktree
- `src/main/snapshots.ts` – Sicherheitsnetz (Snapshots vor riskanten Aktionen)
- `src/main/tools.ts` – Editor, Terminal und Dateimanager starten
- `src/shared/conflict.ts` – Konfliktmarker, triviale Blöcke, Konfliktart; `src/shared/mergecheck.ts` – Prüfung
  gelöster Dateien
- `src/shared/patch.ts` – Diffs in Dateien und Hunks zerlegen (für die KI-Aufteilung)
- `src/shared/i18n.ts`, `src/shared/i18n-en.ts` – Übersetzung: `tr('deutscher Text', { platzhalter })`,
  englische Texte in einer Tabelle mit dem deutschen Text als Schlüssel; ein Test prüft, dass keiner fehlt
- `src/shared/rpc.ts`, `src/preload/index.ts`, `src/renderer/src/api.ts` – IPC zwischen Hauptprozess und
  Oberfläche (`window.gitwerk`, contextIsolation, Sandbox)
- `src/renderer/` – Svelte-Oberfläche (Graph-Layout in `graph.ts`, Diff-Parser und Teil-Patches in `diff.ts`,
  Syntax-Highlighting in `highlight.ts`)
- `electron.vite.config.ts`, `package.json` (`build`) – Build- und Paket-Konfiguration
