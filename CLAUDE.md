# CLAUDE.md – Leitfaden für Claude (und andere KI-Assistenten)

movpot ist ein selbst gehosteter Medienserver (Jellyfin-/Netflix-Stil). Diese Datei erklärt, wie du es **einrichtest**, **aktualisierst** und **weiterentwickelst**. Antworte dem Nutzer auf Deutsch, kurz und ohne Rückfragen, die sich aus dem Repo beantworten lassen.

<details open>
<summary><b>1. Einrichten (Nutzer will movpot installieren)</b></summary>

1. Voraussetzungen prüfen: Docker + Docker Compose (Docker Desktop muss **laufen**), Git.
2. Ins Repo-Verzeichnis wechseln (`cd movpot`) – alle Befehle von dort ausführen.
3. `bash setup-docker.sh` (fragt Medienordner + Port; Standard-Port **1101**) – oder `cp .env.example .env && docker compose up -d --build`.
4. Prüfen: `curl http://localhost:1101/api/health` → `{"status":"ok",…}`.
5. Nutzer öffnet `http://<ip>:1101/admin`, legt beim ersten Besuch das Admin-Konto an.
6. Medien: Im Admin **Bibliotheken → Medien hochladen**. Die Ordner `Filme` und `Serien` legt der Server selbst an.

Typische Fehler:
- *Container-Name `/movpot` bereits belegt* → `docker rm -f movpot`, dann erneut starten (Daten in `./data` bleiben).
- *Port belegt* → `MOVPOT_PORT` in `.env` ändern oder `lsof -ti :1101 | xargs kill`.
- *Docker-Daemon läuft nicht* → Docker Desktop starten.
- *Admin-Passwort vergessen* → `docker compose exec movpot node /app/scripts/admin-recover.mjs --password NEU`.

</details>

<details>
<summary><b>2. Aktualisieren</b></summary>

`bash scripts/update.sh` (Backup der DB → `git pull --ff-only` → Neubau → Health-Check). Ohne Docker: `git pull && npm run dev`. Danach im Browser hart neu laden (Cmd/Strg+Shift+R), sonst zeigt der Service Worker alte Dateien.

</details>

<details>
<summary><b>3. Projektstruktur</b></summary>

| Pfad | Inhalt |
| --- | --- |
| `backend/` | Express + Prisma (SQLite). `src/routes/*` API, `src/services/*` Logik (ffmpeg, IPTV, Mediathek, Scanner), `prisma/schema.prisma`, `assets/iptv-de.m3u` (Offline-Senderliste) |
| `frontend/` | Viewer (React + Vite), Seiten in `src/pages`, Komponenten in `src/components`, Styles in `src/index.css` |
| `admin/` | Management-Oberfläche unter `/admin` |
| `cli/` | Optionale SSH-Installation mit Domain (siehe `docs/CLI.md`) |
| `scripts/` | `update.sh`, `admin-recover.mjs` |
| `docs/` | Zusatzdoku (CLI, Optimizer) |

Ein Server-Prozess liefert API, Viewer (`/`) und Management (`/admin`) aus. Daten liegen in `DATA_DIR` (`/data` im Container), Medien in `MEDIA_ROOT` (`/media`).

</details>

<details>
<summary><b>4. Entwickeln</b></summary>

- Immer im **Repo-Hauptordner** arbeiten (npm-Workspaces); `npm run build:frontend` o. ä. nicht in Unterordnern.
- `npm run dev` baut Viewer + Admin neu und startet den Server (Port **1101**). `npm run lint` = `tsc --noEmit` für alle Pakete. Vor jedem Commit: Lint + `npm run build`.
- Standardport ist überall **1101** (nie 3000).
- `frontend/src/index.css` ist groß; Anpassungen als Block **am Dateiende** anhängen (später gewinnt), keine Regeln mitten im Bestand verstreuen. Keine ungenutzten Klassen/Exports hinterlassen.
- Datenbank-Änderungen: `schema.prisma` + Migration (`npm run prisma:migrate --workspace=movpot-backend -- --name <name>`); Migrationen laufen beim Start automatisch.
- Commit-Nachrichten auf Deutsch, knapp. Arbeitsbranch → Merge nach `main` (Fast-Forward). Keine Secrets, keine `data/`- oder `media/`-Dateien committen.

</details>

<details>
<summary><b>5. Bekannte Besonderheiten</b></summary>

- Browser können AC3/E-AC3/DTS-Ton nicht abspielen; der Server transkodiert solche Tonspuren automatisch (`audioNeedsTranscode` in `frontend/src/format.ts`). Die Watch Party spielt aktuell nur Direct Play.
- Einige Sender-Server (Mediathek-Bilder, IPTV-Streams) blockieren automatisierte Abrufe oder haben kein CORS. IPTV-Streams fallen deshalb automatisch auf `/api/entertain/stream-proxy` zurück. Blockaden **nicht** durch gefälschte Header umgehen.
- Für IPTV gibt es keine Programmdaten (EPG), nur die laufende Senderliste.
- Die Watch Party synchronisiert per Polling (~1,4 s), nicht per WebSocket.
- Docker-Build und `scripts/update.sh` wurden in der Entwicklungsumgebung nicht vollständig end-to-end getestet – bei Fehlern Logs lesen statt raten.

</details>
