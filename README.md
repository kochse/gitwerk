# Gitwerk

Ein Git-Client als [Electrobun](https://electrobun.dev)-App: Bun im Hauptprozess, Svelte 5 + Vite in der
Oberfläche, Git über simple-git.

## Voraussetzungen

Electrobun 2 bringt seine Werkzeuge über **Hutch** mit. Beim ersten Aufruf lädt `npx electrobun` Hutch,
die passende Bun-Version und das Electrobun-SDK herunter (nach `~/.hutch`).

```bash
npx electrobun@2.0.8 prepare   # einmalig: installiert Hutch und richtet .hutch/devkit ein
```

Danach steht der Befehl `hutch` zur Verfügung (ggf. neues Terminal öffnen).

## Starten

```bash
hutch install        # Abhängigkeiten installieren
hutch run dev        # bauen und starten, baut bei Änderungen neu
hutch run typecheck  # TypeScript und Svelte prüfen (svelte-check)
hutch run build      # fertige App für die Verteilung bauen
```

Ein Repository kann beim Start übergeben werden: `GITWERK_OPEN=/pfad/zum/repo hutch run dev`.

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

Den API-Schlüssel legt man über ⚙ neben dem Button fest; er wird im macOS-Schlüsselbund gespeichert
(`Bun.secrets`). Ohne gespeicherten Schlüssel wird `ANTHROPIC_API_KEY` bzw. ein `ant auth login`-Profil verwendet.

## Aufbau

- `src/bun/git.ts` – alle Git-Befehle über simple-git (nur im Bun-Prozess)
- `src/bun/index.ts` – Fenster, Menü, RPC-Handler, Undo, Dateiüberwachung
- `src/bun/ai.ts` – KI-Commit-Nachrichten über das Anthropic-SDK, API-Schlüssel im Schlüsselbund
- `src/shared/rpc.ts` – RPC-Vertrag zwischen Bun und Oberfläche
- `src/renderer/src/api.ts` – RPC-Client in der Oberfläche (`Electroview`)
- `src/renderer/` – Svelte-Oberfläche (Graph-Layout in `graph.ts`, Diff-Parser und Teil-Patches in `diff.ts`,
  Konfliktmarker in `conflict.ts`)
- `electrobun.config.ts`, `hutch.config.ts` – App- und Build-Konfiguration
