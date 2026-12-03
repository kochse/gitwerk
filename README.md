# Gitwerk

Ein Git-Client als Electron-App (electron-vite, React, TypeScript, simple-git).

## Starten

```bash
npm install
node node_modules/electron/install.js   # lädt das Electron-Binary, falls npm das Install-Script blockiert hat
npm run dev                              # Entwicklung mit Hot Reload
npm run build && npm start               # Produktions-Build lokal starten
npm run dist                             # Installer (.dmg / .exe / AppImage) bauen
```

Ein Repository kann direkt beim Start übergeben werden: `npm start -- /pfad/zum/repo`.

## Funktionen

- Verlauf aller Branches mit Commit-Graph (virtualisiert, bis 5000 Commits), Suche nach Nachricht, Autor, Ref oder SHA
- Änderungen: Stage / Unstage einzeln oder alle, Änderungen verwerfen, Diff-Ansicht
- Commit mit Beschreibung, Amend, ⌘/Strg + Enter
- Commit-Details mit Dateiliste und Diff je Datei
- Branches: erstellen, auschecken (auch Remote-Branches), mergen, löschen
- Fetch, Pull (nur Fast-Forward), Push (setzt Upstream beim ersten Push)
- Stashes: anlegen, anwenden, pop, verwerfen
- Repository öffnen, klonen, zuletzt geöffnete Repositories
- Automatische Aktualisierung bei Dateiänderungen (chokidar)

## Aufbau

- `src/main/git.ts` – alle Git-Befehle über simple-git (nur im Main-Prozess)
- `src/main/index.ts` – Fenster, IPC-Handler, Dateiüberwachung
- `src/preload/index.ts` – schmale API `window.git` über `contextBridge`
- `src/renderer/` – React-Oberfläche (Graph-Layout in `graph.ts`)
