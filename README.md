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

- Verlauf aller Branches mit Commit-Graph (virtualisiert, bis 5000 Commits), Suche nach Nachricht, Autor, Ref oder SHA
- Änderungen: Stage / Unstage einzeln oder alle, Änderungen verwerfen
- Diff groß in der Mitte, Schriftgröße per A−/A+ einstellbar
- Commit mit Beschreibung, Amend, ⌘/Strg + Enter
- Commit-Details mit Dateiliste und Diff je Datei
- Branches: erstellen, auschecken (auch Remote-Branches), mergen, löschen
- Fetch, Pull (nur Fast-Forward), Push (setzt Upstream beim ersten Push)
- Stashes: anlegen, anwenden, pop, verwerfen
- Repository öffnen, klonen, zuletzt geöffnete Repositories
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

### KI-Commit-Nachrichten

„✨ KI-Nachricht“ in der Commit-Box lässt Claude (Claude Opus 5.5 über die Anthropic API) Zusammenfassung
und Beschreibung aus den gestagten Änderungen schreiben – bei Amend inklusive des letzten Commits. Sprache
und Stil richten sich nach den letzten Commits des Repositorys. Dafür werden der gestagte Diff, die
Dateiübersicht, der Branch-Name und die letzten Commit-Betreffs an die Anthropic API gesendet; sehr große
Diffs werden gekürzt (Hinweis in der App).

Den API-Schlüssel legt man über ⚙ neben dem Button fest; er wird mit Electrons `safeStorage`
verschlüsselt gespeichert (macOS: Schlüssel im Schlüsselbund). Ohne gespeicherten Schlüssel wird `ANTHROPIC_API_KEY` bzw. ein `ant auth login`-Profil verwendet.

## Aufbau

- `src/main/git.ts` – alle Git-Befehle über simple-git (nur im Hauptprozess)
- `src/main/index.ts` – Fenster, Menü, IPC-Handler, Undo, Dateiüberwachung
- `src/main/ai.ts` – KI-Commit-Nachrichten über das Anthropic-SDK, API-Schlüssel verschlüsselt per `safeStorage`
- `src/preload/index.ts` – stellt der Oberfläche `window.gitwerk` bereit (contextIsolation, Sandbox)
- `src/shared/rpc.ts` – IPC-Kanäle und Brücke zwischen Hauptprozess und Oberfläche
- `src/renderer/src/api.ts` – Git-API der Oberfläche auf Basis von `window.gitwerk`
- `src/renderer/` – Svelte-Oberfläche (Graph-Layout in `graph.ts`, Diff-Parser und Teil-Patches in `diff.ts`,
  Konfliktmarker in `conflict.ts`)
- `electron.vite.config.ts`, `package.json` (`build`) – Build- und Paket-Konfiguration
