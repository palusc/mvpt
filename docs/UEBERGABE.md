# Übergabe – Stand für die nächste Claude-Code-Session

Diese Datei gibt einer neuen Session den Kontext. Zusätzlich gilt `CLAUDE.md` im Repo-Hauptordner.

## Arbeitsweise (wichtig)
- Antworten auf **Deutsch, kurz, ohne Rückfragen**, die sich aus dem Repo beantworten lassen. Nicht kommentieren oder Alternativen vorschlagen, sondern die Aufgabe ausführen und das Ergebnis melden.
- Nur der Branch **`main`**. Commits auf Deutsch, knapp. Vor jedem Commit `npm run lint` und `npm run build` (im Repo-Hauptordner).
- Update auf dem Mac: `cd ~/mvpt && git pull && docker compose up -d --build`, danach im Browser hart neu laden (Cmd+Shift+R).
- Der Git-Verlauf wurde bewusst gekürzt (ein Startcommit + die letzten Änderungen). Auf dem Mac nach der Kürzung: `git fetch && git reset --hard origin/main`.
- Keine Secrets, keine `data/`- oder `media/`-Dateien committen. Sender-Blockaden **nicht** mit gefälschten Headern umgehen.
- UI-Stil: durchgehend rund (Pillen/Kreise), einheitliche Köpfe/Abstände, keine harten Kanten oder Linien an Kacheln, nichts Unerklärtes anzeigen (z. B. kein „Ton umgewandelt"). Neue CSS-Regeln als Block **am Ende** von `frontend/src/index.css` anhängen (viele ältere Regeln nutzen `!important`).

## Aufbau
Siehe `CLAUDE.md` (Tabelle Projektstruktur). Ein Server liefert API, Viewer (`/`) und Admin (`/admin`) auf Port **1101**.

## Installation auf dem NAS (ohne Build, ohne git)
```
mkdir -p /volume1/docker/movpot && cd /volume1/docker/movpot
curl -fsSL https://raw.githubusercontent.com/palusc/mvpt/main/docker-compose.nas.yml -o docker-compose.yml
docker compose up -d
```
- Das Image `ghcr.io/palusc/mvpt:latest` baut GitHub Actions bei jedem Push auf `main` (ca. 10 Minuten, Intel + ARM). Das Paket muss **öffentlich** sein (ist es).
- **Nicht** „Projekt aus Git-URL erstellen" in der NAS-Oberfläche verwenden (braucht `git`, scheitert).
- Vorhandene NAS-Filme: in `docker-compose.yml` die Zeile `/volume1/video:/media/nas:ro` aktivieren/anpassen, dann im Admin unter Bibliotheken → Ordner wählen → `nas`.
- Update auf dem NAS: `docker compose pull && docker compose up -d`.

## Wiedergabe / Performance (zuletzt bearbeitet)
- Direct Play (`GET /api/media/:id/stream`): offene Range-Anfragen werden in **12-MB-Stücken** beantwortet (`DIRECT_CHUNK_BYTES`), damit der Browser nicht den ganzen Film vorlädt.
- Transcode (`GET /api/media/:id/transcode`, `backend/src/services/transcode.ts`):
  - H.264 (8 Bit) und keine Qualitätsstufe → Video wird **umgepackt** (`-c:v copy`, `-readrate 2`), nur Ton → AAC. Start am Keyframe davor (Bild und Ton beginnen gemeinsam; Position kann um wenige Sekunden abweichen).
  - Sonst (HEVC, 10 Bit, Qualitätsstufe) Neukodierung ohne B-Frames (libx264 CRF 21 / Hardware je nach Einstellung).
  - Läuft mit `nice`, höchstens `MAX_TRANSCODES` (Standard 2) gleichzeitig, sonst HTTP 503.
- Cover-/Vorschaubild-ffmpeg-Jobs sind über `backend/src/services/limiter.ts` auf `FFMPEG_PARALLEL` (Standard 2) begrenzt.
- Die Startseiten-Vorschau spielt **nur direkte MP4-Trailer**, nie die eigene Filmdatei (zog dauerhaft Daten vom NAS).
- Browser können AC3/E-AC3/DTS nicht → Server wandelt Ton automatisch (`audioNeedsTranscode` in `frontend/src/format.ts`).

## Offene Punkte / noch nicht verifiziert
1. **NAS-Praxistest** der Wiedergabe mit großen Dateien (HEVC/4K, hohe Bitraten): CPU, RAM, Datenmenge, ob Seeking sauber ist. Bei Problemen `docker compose logs --tail 80` plus Codec/Größe der Datei.
2. **Mediathek lädt beim Vater nicht richtig** – vermutlich Netzwerk/DNS (`mediathekviewweb.de`) auf dem NAS; im Code gibt es keinen Key dafür.
3. Bildqualität: Direct Play ist pixelgleich getestet. Admin → Einstellungen → Standardqualität soll **Original** sein. Mediathek spielt die Sender-URL direkt, Trailer kommen von YouTube.
4. Watch Party bricht manchmal ab (Ursache nicht gefunden; Auto-Recovery eingebaut). Synchronisation per Polling (~1,4 s).
5. Nicht end-to-end getestet: Docker-Build, `scripts/update.sh`, echte Streams, TV-Ansicht („Fernseheransicht"), Handy-Ansicht von Player/Watch Party/Detail-Fenster.
6. Kein EPG für IPTV. YouTube-Trailer im Detail-Fenster haben schwarze Balken/begrenzte Qualität (YouTube).
7. Der alte Remote-Branch `claude/festive-brown-sjgskj` auf GitHub sollte manuell gelöscht werden (alter Verlauf).
8. `LICENSE`/`vercel.json`: Entscheidung offen.

## Funktionen, die zuletzt geändert wurden
- Mein Bereich: Tabs Verlauf / Watchlist / Einstellungen mit einheitlichen Köpfen. Die alte Seite `/watchlist` leitet nach `/me?tab=watchlist`.
- „Weiterschauen" entfernen (X im Detail-Fenster) nur, wenn es aus der Weiterschauen-Reihe geöffnet wurde; Fortschritt bleibt (`Progress.hiddenFromContinue`).
- Watch Party ist pro Gerät standardmäßig **aus** (Einstellungen → Watch Party); Start nur über das Detail-Fenster.
- Export `.mvpt` mit optionalen API-Keys (TMDB-Key, Webhook-URL; nie Passwörter/PINs/MCP-Token). Die Mediathek braucht keinen Key.
- Hero: Logo/Titel und Infozeile zentriert über der Buttonzeile (23 px Einzug = Rundung der Buttons); Hero setzt beim Wechsel Start/Filme/Serien zurück.

## Lokale Entwicklung
```
npm install
npm run dev        # baut Viewer + Admin, startet Server auf :1101
npm run lint
npm run build
```
Erster Besuch von `/admin` legt das Admin-Konto an. TMDB-Key (kostenlos auf themoviedb.org) in Admin → Einstellungen eintragen.
