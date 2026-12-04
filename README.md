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
npm run dist         # fertige App für die Verteilung bauen (electron-builder)
```

Ein Repository kann beim Start übergeben werden: `GITWERK_OPEN=/pfad/zum/repo npm run dev`.

## Funktionen

- Verlauf aller Branches mit Commit-Graph (virtualisiert, bis 5000 Commits), Suche nach Nachricht, Autor, Ref, SHA sowie Code-Inhalt (`-S` / `-G` Pickaxe)
- Änderungen: Stage / Unstage einzeln oder alle, Änderungen verwerfen, `.gitignore`-Helfer für neue Dateien
- Diff groß in der Mitte, untereinander oder nebeneinander, geänderte Wörter hervorgehoben, Schriftgröße per A−/A+
- Zwei beliebige Commits, Branches oder Tags vergleichen (`A..B` direkt oder `A...B` über Merge-Base)
- Datei-Historie (folgt Umbenennungen), Blame je Datei und Wiederherstellen einzelner Dateien aus älteren Ständen
- Commit mit Beschreibung, Amend, optionalem GPG/SSH-Signieren (`-S`), ⌘/Strg + Enter
- Commit-Details mit Dateiliste, Signatur-Status und Diff je Datei
- Branches: erstellen, auschecken (auch Remote-Branches), mergen (Standard, `--no-ff`, `--squash`), löschen (lokal und auf Remote)
- Fetch, Pull (Fast-Forward, Rebase + Autostash, Merge), Push (normal, `--force-with-lease`, Tags pushen/löschen) mit Fortschrittsbalken und Abbrechen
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

### Wie in GitKraken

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
  Konflikt-Editor je Datei (unsere / deren / beide pro Konfliktblock) oder ganze Datei übernehmen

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
niedriges Anfragelimit). Gitwerk liest nur; Pull Requests werden im Browser erstellt.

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

## Aufbau

- `src/main/git.ts` – alle Git-Befehle über simple-git (nur im Hauptprozess)
- `src/main/index.ts` – Fenster, Menü, IPC-Handler, Undo, Dateiüberwachung
- `src/main/ai.ts` – KI-Funktionen über das Anthropic-SDK, API-Schlüssel verschlüsselt per `safeStorage`
- `src/main/github.ts` – Pull Requests und CI-Status über die GitHub-API
- `src/shared/patch.ts` – Diffs in Dateien und Hunks zerlegen (für die KI-Aufteilung)
- `src/preload/index.ts` – stellt der Oberfläche `window.gitwerk` bereit (contextIsolation, Sandbox)
- `src/shared/rpc.ts` – IPC-Kanäle und Brücke zwischen Hauptprozess und Oberfläche
- `src/renderer/src/api.ts` – Git-API der Oberfläche auf Basis von `window.gitwerk`
- `src/renderer/` – Svelte-Oberfläche (Graph-Layout in `graph.ts`, Diff-Parser und Teil-Patches in `diff.ts`,
  Konfliktmarker in `conflict.ts`)
- `electron.vite.config.ts`, `package.json` (`build`) – Build- und Paket-Konfiguration
