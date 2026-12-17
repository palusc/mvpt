# movpot

Eigene, selbst gehostete Jellyfin-Alternative: Mediathek scannen, streamen (Direct Play oder Server-Transcoding via ffmpeg), gemeinsames Domain-Passwort mit bis zu 5 Profilen (optional mit PIN) und Wiedergabefortschritt.

Eine Domain, ein Server-Prozess, zwei Oberflächen:

- **movpot** (`frontend/`) — unter `/` erreichbar: die normale, reine Ansicht zum Durchsuchen und Abspielen. Kann selbst nichts konfigurieren; Titel, Farbe und Bibliotheken kommen vollständig aus dem Management. Zuschauer melden sich mit eigenem Konto an.
- **movpot Management** (`admin/`) — unter `/admin` erreichbar: Admin-only Oberfläche zum Anlegen/Scannen/Löschen von Bibliotheken, Kontenverwaltung und Instanz-Einstellungen (Name, Akzentfarbe, Module).

Im Betrieb baut der Server (`backend/`) beide als statische Dateien mit aus und liefert sie selbst aus — kein separater Reverse-Proxy für `/admin` nötig, nur eine Domain zeigt auf einen Port.

## Stack

- **Backend**: Node.js 22, TypeScript, Express, Prisma (SQLite), JWT-Auth, ffmpeg/ffprobe
- **Frontend/Admin**: React, Vite, React Router (beide vom selben Server unter `/` und `/admin` ausgeliefert)
- **Deployment**: Docker / Docker Compose (amd64 & arm64 — Heimnetz, NAS, Raspberry Pi, VPS), lokal per Node.js oder per optionaler SSH-CLI (`cli/`)

## Installation mit Docker (empfohlen für Heimnetz, NAS & Home-Server)

Für ein privates Heimnetz brauchst du **keine Domain**, keinen Reverse Proxy und keine SSH-CLI — ein einziger Container reicht (inkl. `ffmpeg`/`ffprobe`, Datenbank-Migrationen, Viewer und Management).

### Schnellstart (1 Befehl)

```bash
git clone <repo-url> movpot && cd movpot && bash setup-docker.sh
```

Das Skript fragt nur nach deinem Medien-Ordner und Port, erzeugt automatisch einen sicheren `JWT_SECRET`, startet den Container und zeigt dir direkt die Heimnetz-Adressen an.

### Oder manuell mit Docker Compose

```bash
cp .env.example .env
# Optional: MEDIA_DIR=/mnt/nas/medien und JWT_SECRET=$(openssl rand -hex 32) setzen
docker compose up -d --build
```

Danach ist movpot sofort im gesamten Heimnetz erreichbar:

```
movpot (Viewer)      http://<ip-deines-servers>:3000/
movpot (Management)  http://<ip-deines-servers>:3000/admin
```

### Ersteinrichtung im Browser

1. Öffne `http://<ip-deines-servers>:3000/admin`.
2. Beim allerersten Start erscheint automatisch die **Ersteinrichtung** — dort legst du den Admin-Account fest. Weitere Konten für Familie & Freunde legst du unter **Konten** an.
3. Beim ersten Start legt movpot im Medienordner automatisch die Ordner **`Filme`** und **`Serien`** an (im Container `/media/Filme`, `/media/Serien`). Unter **Bibliotheken → Medien hochladen** ziehst du Dateien oder ganze Ordner hinein: Filme landen in `Filme`, Episoden (`Show.S01E02.mkv`) automatisch in `Serien/Show/Staffel 01`. Du kannst Dateien auch direkt per Netzwerkfreigabe in diese Ordner legen und dann **Scannen** drücken. Weitere Ordner bindest du unter „Weiteren Ordner einbinden (erweitert)“ ein.
4. Mediathek (ARD, ZDF, arte …), IPTV (deutsche Senderliste) und Live-TV sind ab Werk aktiv.

### Aktualisieren

```bash
cd movpot
bash scripts/update.sh
```

Das Skript sichert die Datenbank (`data/backups/`), holt die neue Version (`git pull`), baut den Container neu und wartet, bis der Server antwortet. Datenbank-Migrationen laufen beim Start automatisch. Die installierte Version steht im Admin auf dem Dashboard. Wer das fertige Image nutzt (`image: ghcr.io/palusc/mvpt:latest` in `docker-compose.yml`, siehe dort), aktualisiert mit `docker compose pull && docker compose up -d` oder lässt Watchtower das übernehmen. Das Image baut GitHub Actions bei jedem Push auf `main`.

### Alternativ direkt mit `docker run`

```bash
docker build -t movpot .
docker run -d \
  --name movpot \
  --restart unless-stopped \
  -p 3000:3000 \
  -e JWT_SECRET="$(openssl rand -hex 32)" \
  -e TZ=Europe/Berlin \
  -v "$(pwd)/data:/data" \
  -v "/pfad/zu/deinen/medien:/media:ro" \
  movpot
```

### Wichtige Umgebungsvariablen

| Variable | Standard | Beschreibung |
| --- | --- | --- |
| `PORT` / `MOVPOT_PORT` | `3000` | Port im Container bzw. am Host |
| `DATA_DIR` | `/data` | Persistentes Verzeichnis für die SQLite-Datenbank |
| `MEDIA_ROOT` | `/media` | Eingrenzender Stammordner für den Bibliotheks-Browser |
| `JWT_SECRET` | *(zufällig)* | Langer geheimer Schlüssel, damit Logins nach Neustarts gültig bleiben |
| `AUTO_SCAN_MINUTES` | `0` | Optionales automatisches Nachscannen aller Bibliotheken (z.B. `60`) |
| `TRUST_PROXY` | `loopback, linklocal, uniquelocal` | Reverse-Proxy-Vertrauen (z.B. Nginx Proxy Manager, Traefik, Caddy) |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | *(leer)* | Optionaler Headless-Admin beim allerersten Start |
| `DISABLE_DEMO_SEED` | `true` (Docker) | Keine Demo-Filme/-Serien anlegen |
| `DISABLE_IPTV_SEED` | `false` | Keine automatische deutsche IPTV-Senderliste beim ersten Start importieren |
| `SITE_NAME` | *(leer)* | Optionaler Instanzname beim allerersten Start |
| `MAX_UPLOAD_GB` | `2` | Maximale Dateigröße pro Upload in GB (für ganze Filme oft `10`–`40`) |

### Admin-Passwort vergessen (Konsolenzugriff)

Wer auf dem Server selbst Zugriff hat, braucht keinen Login, um sich wieder einzuloggen:

```bash
npm run admin-recover                            # Admin-Konten auflisten
npm run admin-recover -- --password NEUES-PASSWORT        # Passwort zurücksetzen
npm run admin-recover -- --password NEUES-PASSWORT alice  # gezielt ein Konto
npm run admin-recover -- --fresh                 # alles zurücksetzen, Ersteinrichtung erscheint wieder
```

Im Docker-Container:

```bash
docker compose exec movpot node /app/scripts/admin-recover.mjs --password NEUES-PASSWORT
docker compose exec movpot node /app/scripts/admin-recover.mjs --fresh
```

## Mediathek, IPTV & Fotos

Drei zusätzliche Bereiche im Viewer, alle über **Management → Einstellungen → Module & Tools** ein- und ausblendbar:

- **Mediathek** (`/mediathek`) — Suche über ARD, ZDF, 3sat, arte & Co. Die Ergebnisse kommen über [MediathekViewWeb](https://mediathekviewweb.de), das die offizielle Film-Liste der Öffentlich-Rechtlichen indexiert und dieselben direkten MP4-URLs liefert, die die Sender-Player selbst nutzen. Kein Scraping, kein API-Key, keine Kopie auf der Festplatte: die Videos laufen direkt im Browser, Vorschaubilder zieht der Server per ffmpeg aus dem Stream.
- **IPTV** (`/iptv`) — beliebige M3U-Playlists importieren (*Management → IPTV & M3U*), Sender nach Gruppe filtern und live schauen. HLS (`m3u8`) spielt Safari nativ, Chrome/Android über hls.js. Vorschlag in der Admin-Maske: [iptv-org Deutschland](https://iptv-org.github.io/iptv/countries/de.m3u) (öffentlich gelistete Streams, Verfügbarkeit ändert sich laufend).
- **Fotos** (`/photos`) — Bild-Bibliotheken (Typ **Fotos**) mit Raster-Thumbnails, Lightbox und Vollbild. Thumbnails erzeugt ffmpeg beim ersten Aufruf.

Bibliothekstypen sind damit: Filme, Serien, **Fotos**. Foto-Bibliotheken werden beim Scan wie gewohnt eingelesen (Breite/Höhe per ffprobe, kein TMDB-Lookup).

## Gemessene Qualität statt fester CRF-Rate (Optimizer)

Das Profil **Gemessene Qualität (VMAF)** im Admin-Optimizer stellt pro Film ein Qualitätsziel ein statt einer festen CRF-Rate: Er encodiert ein Sample, misst die tatsächliche Bildqualität mit [libvmaf](https://github.com/Netflix/vmaf) und wählt den CRF, der genau dein Ziel noch erreicht — dann läuft der komplette Film mit diesem Wert.

- **Was es ist:** echte Qualitätsmessung plus AV1/HEVC. Kein neuronaler Codec — „AI-Kompression" von kommerziellen Tools macht genau das.
- **Ziel:** VMAF 95 ≈ visuell nicht vom Original zu unterscheiden; 92/90 spart mehr.
- **Messwerte** (1080p-Referenz auf realistischem Quellmaterial): VMAF 95 bei **68 % kleiner**. Eine CRF-10-Quelle wurde 93,8 % kleiner — je stärker die Quelle schon komprimiert war, desto geringer die Ersparnis.
- **Codec:** x265 (HEVC) — dessen VMAF-Kurve hat echten Verlauf. AV1 spart mehr, aber VMAF ist auf dunklem Material unempfindlich, deshalb ist AV1 opt-in: `OPTIMIZER_VMAF_CODEC=av1`.
- **Sicherheit:** Erreicht ein Film das Ziel nicht (z. B. extrem dunkle Szenen), wird er übersprungen statt unter der gewünschten Qualität gespeichert.
- **Docker:** Debian-ffmpeg hat kein `--enable-libvmaf`; im Container ist das Profil daher ausgeblendet. Auf macOS mit Homebrew-ffmpeg oder einem selbst gebauten ffmpeg ist es verfügbar.

## Alternative Installation per CLI (SSH + öffentliche Domain)

Die CLI läuft auf deinem eigenen Rechner (Laptop) und richtet movpot **per SSH auf deinem Home-Server** ein — dem Rechner, auf dem die Filme liegen. Du musst dich also nicht selbst auf dem Home-Server einloggen; die CLI übernimmt das.

Voraussetzung:
- Auf deinem Laptop: ein `ssh`-Client und `rsync` (auf macOS/Linux beide vorinstalliert) sowie Node.js.
- Auf dem Home-Server, per SSH erreichbar: Node.js 20+ sowie `ffmpeg`/`ffprobe` im PATH (für Metadaten-Scan und Transcoding). `git` wird dort nicht benötigt — die CLI kopiert den Code direkt vom Laptop rüber.

```bash
[ -d movpot ] || git clone https://github.com/palusc/movpot.git; cd movpot && git pull && node cli/bin/movpot.js
```

Dieser eine Befehl funktioniert immer, egal ob der `movpot`-Ordner schon existiert oder nicht — einfach genau diese Zeile jedes Mal neu einfügen, nicht mehrere Zeilen einzeln nacheinander (sonst schlägt `cd movpot` fehl, falls der Ordner noch nicht existiert).

Das startet einen interaktiven Assistenten, der nur fragt:

1. **Domain** — unter der movpot erreichbar sein soll (z.B. `filme.meinedomain.de`).
2. **SSH-Ziel** deines Home-Servers — z.B. `pi@192.168.1.50` (Standard-Port 22).
3. **Direkt** oder **Tunnel** (siehe unten).
4. **Admin-Benutzername und -Passwort** — damit meldest du dich danach unter `/admin` an.

Die CLI verbindet sich per SSH, lädt movpot auf den Home-Server (klont es beim ersten Mal, aktualisiert es sonst), installiert und baut dort alles automatisch (Backend, movpot, Management, Datenbank-Migration, Admin-Account), und startet den Server dauerhaft im Hintergrund dort — auch nachdem die SSH-Verbindung getrennt wurde. Am Ende zeigt sie die fertigen URLs an, z.B.:

```
movpot (Viewer)      https://filme.meinedomain.de/
movpot (Management)  https://filme.meinedomain.de/admin
```

Unter `/admin` direkt mit dem Benutzernamen/Passwort aus Schritt 4 anmelden — kein Registrieren nötig, der Admin-Account existiert schon.

**Zuschauer-Login:** Ein Login-Formular für alle — Benutzername und Passwort, ob Admin oder Zuschauer. Konten legst du unter **Konten** im Management an (oder Zuschauer registrieren sich selbst, solange *Registrierung* in den Einstellungen aktiv ist). Fortschritt und Watchlist gehören zum jeweiligen Konto. Die Sitzung bleibt 30 Tage gültig; falsche Passwörter werden nach 5 Versuchen pro Minute gesperrt.

Für einen erneuten Start nach einem Neustart des Home-Servers reicht auf dem Laptop wieder einfach `node cli/bin/movpot.js` (fragt nichts mehr, da schon eingerichtet).

Bei der Einrichtung fragt der Assistent, wie die Domain den Home-Server erreichen soll — **Direkt** oder **Tunnel** — und übernimmt danach so viel wie möglich automatisch:

**Direkt** — für einen Server, der von außen erreichbar ist (eigener VPS, oder Heimserver mit Portfreigabe für 80/443 und fester/bekannter IP):
- Ermittelt die öffentliche IP dieses Servers und zeigt genau an, welchen **A-Record** beim Domain-Anbieter angelegt werden muss (der einzige Schritt, den nur du beim Anbieter selbst machen kannst).
- Bietet an, [Caddy](https://caddyserver.com) zu installieren, falls nötig (Debian/Ubuntu und macOS haben einen fertigen Ein-Zeiler).
- Erzeugt eine `Caddyfile` und startet `caddy run` bei `movpot start` automatisch im Hintergrund mit — Caddy besorgt selbstständig ein HTTPS-Zertifikat (Let's Encrypt). Keine manuelle NGINX-Konfiguration nötig.

**Tunnel** — für einen Server hinter einem normalen Heimrouter ohne Portfreigabe/mit wechselnder IP (typisch bei vielen Privatanschlüssen, "CGNAT"). Der Server baut die Verbindung selbst nach außen auf ([Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/)) — keine Portfreigabe, keine öffentliche IP nötig:
- Voraussetzung (einmalig, falls noch nicht vorhanden): die Domain muss bei einem kostenlosen Cloudflare-Account als DNS-Zone eingetragen sein (Nameserver beim Registrar auf die von Cloudflare angezeigten ändern).
- Bietet an, `cloudflared` zu installieren, falls nötig, und führt bei Bedarf durch den einmaligen Cloudflare-Login (Browser-Link).
- Legt den Tunnel an und setzt den DNS-Eintrag **automatisch** — kein manueller A-Record nötig.
- Startet `cloudflared tunnel run` bei `movpot start` automatisch im Hintergrund mit.

In beiden Modi bleibt nur der jeweils unvermeidbare manuelle Schritt (A-Record bzw. einmaliger Cloudflare-Login/Domain-Zuordnung) übrig — alles andere übernimmt die CLI, per SSH auf dem Home-Server.

Für automatisierte/nicht-interaktive Installationen (CI, Skripte) nimmt `setup` auch Flags statt Prompts entgegen: `node cli/bin/movpot.js setup --domain=filme.meinedomain.de --ssh=pi@192.168.1.50 --tunnel --admin-user=admin --admin-pass=einSicheresPasswort`. Ohne `--admin-pass=` wird automatisch ein zufälliges Passwort erzeugt und am Ende angezeigt.

## Deinstallieren

```bash
node cli/bin/movpot.js delete
```

Fragt, was gelöscht werden soll: **nur Server** (stoppt movpot auf dem Home-Server und entfernt den kompletten `~/movpot`-Ordner inkl. Datenbank per SSH — Mediendateien außerhalb davon bleiben unberührt), **nur Laptop** (entfernt nur die lokale Verbindungs-Konfiguration hier) oder **beides**. Nicht-interaktiv: `node cli/bin/movpot.js delete --target=server|laptop|both --yes`.

Willst du movpot stattdessen direkt auf der Maschine einrichten, auf der du gerade sitzt (z.B. weil du dich bereits selbst per SSH auf dem Home-Server eingeloggt hast), ohne den Umweg über eine weitere SSH-Verbindung: `node cli/bin/movpot.js --local` (nimmt dann nur noch Domain + Direkt/Tunnel entgegen, keine SSH-Frage).

## Setup ohne CLI (für die Entwicklung)

```bash
# Backend
cd backend
cp .env.example .env
npm install
npm run prisma:migrate -- --name init
npm run dev

# movpot (neues Terminal)
cd frontend
npm install
npm run dev

# Management (neues Terminal)
cd admin
npm install
npm run dev
```

Im Dev-Modus laufen movpot und Management als separate Vite-Dev-Server auf `:5173` bzw. `:5174` (mit Hot Reload), Backend auf `:4000`. Die `/admin`-Pfad-Verschmelzung unter einer Domain greift erst im Produktions-Build (`npm run build`), den die CLI übernimmt.

## Ansicht pro Gerät

Unter *Mein Bereich → Einstellungen → Ansicht auf diesem Gerät* wählst du pro Gerät: Automatisch, Laptop, Handy oder Fernseher. Der Fernseher-Modus bringt große Oberfläche und Steuerung per Fernbedienung (Pfeiltasten, OK, Zurück, Medientasten).

## Features

- **Auto-Genres**: der Scanner erkennt Genres ohne Online-Metadaten — entweder aus einem Genre-benannten Unterordner (`movies/Action/Foo.mp4`) oder per Schlüsselwort im Dateinamen.
- **Suche & Filter**: Volltextsuche im Titel, Filter nach Bibliothek und Genre, Sortierung nach Titel/Datum/Dauer/Größe.
- **Trailer**: Admin kann pro Titel eine Trailer-URL hinterlegen; im Player erscheint dann "Trailer ansehen" (öffnet in neuem Tab).
- **Filmreihen**: der Scanner erkennt Franchises automatisch, sobald mindestens zwei Titel in der Bibliothek zusammengehören — mit zwei Signalen: bevorzugt ein eingebetteter `show`/`series`/`album`-Metadaten-Tag in der Datei selbst (falls vorhanden, die verlässlichste Quelle, da explizit vom Tagging-Tool gesetzt), sonst eine Titel-Heuristik (Jahr/Teil-Nummer/römische Ziffer am Ende abtrennen, Artikel/Bindewörter/Edition-Zusätze normalisieren). Läuft bei jedem Scan neu über den gesamten Bibliotheksbestand, nie manuell angestoßen; Reihen-Namen im Management umbenennbar.
- **Saisonale Vorschläge**: kalenderbasierte Reihen wie "🎃 Monstober" (Ende September–Mitte November: Halloween/Horror/Disney-Keywords) oder Weihnachtstitel im Dezember — per Schlüsselwortabgleich gegen Genre/Titel/Beschreibung, erweiterbar um weitere Zeitfenster.
- **Lernende Empfehlungen**: `/media/recommended` kombiniert Item-basiertes kollaboratives Filtern ("Nutzer, die du auch gesehen hast, sahen auch…", berechnet aus dem Wiedergabeverlauf aller Nutzer) mit den meistgeschauten Genres, mit Fallback auf zuletzt hinzugefügte Titel. Auf der Player-Seite zeigt "Ähnliche Titel" (`/media/:id/similar`) dieselbe Reihe, gemeinsam geschaute Titel und Genre-Nachbarn.
- **Zufall**: "🎲 Überrasch mich" springt zu einem zufälligen (optional genre-gefilterten) Titel.
- **Watchlist**: Titel merken (★-Toggle auf Karten und im Player), eigene Watchlist-Seite.
- **Gemeinsam schauen**: Player erzeugt einen Raumcode; andere treten per Code bei (`/room/:code`), Play/Pause/Sprung wird alle paar Sekunden zwischen allen Teilnehmern synchronisiert (Polling, kein WebSocket).
- **Banner**: Startseite zeigt einen großen Hero-Banner mit einem vorgeschlagenen Titel.
- **Statistiken**: Gesamtspielzeit/-größe, Meistgesehen, Breakdown nach Genre/Auflösung/Codec — sowohl in movpot (`/stats`) als auch im Management-Dashboard.
- **Live TV** (`/live`): pseudo-live Sender, die rund um die Uhr durch die Bibliothek rotieren — beim Einschalten steigt man genau dort ein, wo die Sendung gerade wäre, komplett zustandslos aus der Uhrzeit berechnet (kein Playback-Cursor wird gespeichert; zwei Zuschauer zur selben Sekunde sehen exakt dieselbe Stelle). Jeder Sender ist rein filterbasiert definiert (gemischt/Film/Serie/Genre/saisonal), nie eine feste Titelliste. Ein Tag ist in vier Tagesabschnitte eingeteilt, die je nach vorhandenem Genre unterschiedlich befüllt werden (z.B. Horror eher nachts, Familie eher morgens), und die Reihenfolge rotiert täglich neu, damit sich nichts identisch wiederholt. Serienfolgen, die zur selben Serie gehören (Metadaten-Tag oder Filmreihe), laufen dabei immer in der richtigen Reihenfolge weiter — auch wenn eine Sendung am selben Tag mehrfach vorkommt. Der gemischte "Prime"-Sender kann optional an eine Saison gekoppelt werden: läuft sie gerade (z.B. Monstober), tauchen passende Titel automatisch häufiger auf, ohne den Rest der Bibliothek zu verdrängen — ein reiner Boost, kein Ausschluss. Ab Werk sieben Sender (Prime, Film, Serien, 2000er Serien, Slasher, Romance, Family), im Management frei anlegbar/bearbeitbar/löschbar. Dazu ein Programmguide (`/guide`) mit Vorschau der nächsten Stunden auf allen Sendern.
- **Playlists** (`/playlists`): durchstöberbare Themen-Regale ohne Live-Programm — zeigen einfach alle Titel, deren Genre oder Titel/Beschreibung zu den hinterlegten Genres/Stichwörtern passt (z.B. "Romance" als Genre, "barbie" als Stichwort). Ab Werk Monstober, Romance, Family-Filme und Barbie, im Management frei konfigurierbar.

## Architektur

- `backend/src/services/scanner.ts` — durchsucht Bibliothekspfade rekursiv, liest technische *und* eingebettete Metadaten (Titel/Genre/Beschreibung/Serien-Tag) per `ffprobe`, gruppiert Filmreihen (`groupIntoCollections`), legt `MediaItem`-Einträge an.
- `backend/src/services/recommendations.ts` — Item-basiertes kollaboratives Filtern über die `Progress`-Tabelle, plus "ähnliche Titel" (Reihe → gemeinsam geschaut → gleiches Genre).
- `backend/src/services/seasonal.ts` — Kalenderfenster + Schlüsselwörter für saisonale Vorschläge.
- `backend/src/services/channelSchedule.ts` — Kern der Live-TV-Sender: gruppiert Serienfolgen zu rotierenden Einheiten, baut daraus einen deterministischen 24h-Sendeplan pro Tag/Sender (Tagesabschnitt-Bucketing nach Genre, tagesweise neu gemischt, optionaler saisonaler Rotations-Boost), löst "was läuft gerade" rein aus der Uhrzeit auf.
- `backend/src/routes/playlists.ts` — Playlists auflisten/anzeigen (Genre-/Stichwort-Filter gegen die Bibliothek), Admin-CRUD.
- `backend/src/routes/media.ts` — `/stream` (Direct Play, Range-Support), `/transcode` (live `ffmpeg`), Suche/Filter/Sortierung, `/genres`, `/random`, `/recommended`, `/seasonal`, `/continue-watching`, `/:id/similar`, Admin-`PATCH` für Genre/Beschreibung/Trailer.
- `backend/src/routes/collections.ts` — Filmreihen auflisten/anzeigen, Admin-Umbenennung.
- `backend/src/routes/channels.ts` — Sender auflisten, `/now` (aktuelles Programm + live Startposition), `/guide` (EPG), `/stream` (live-Transcoding ab aktueller Position), Admin-CRUD.
- `backend/src/routes/watchlist.ts` — Watchlist pro Nutzer.
- `backend/src/routes/rooms.ts` — "Gemeinsam schauen"-Räume (Code, Host, Wiedergabeposition, Play-Status).
- `backend/src/routes/stats.ts` — Aggregat-Statistiken inkl. Meistgesehen und Genre-Breakdown.
- `backend/src/routes/settings.ts` — Instanz-Einstellungen (öffentlich lesbar, nur Admin schreibbar).
- `backend/src/routes/users.ts` — Nutzerverwaltung (nur Admin).
- `backend/prisma/schema.prisma` — Datenmodell: `User`, `Library`, `MediaItem`, `Progress`, `Settings`, `Watchlist`, `WatchRoom`, `Collection`, `Channel`, `Playlist`.
- `frontend/src/pages` — Login/Registrierung, Bibliothek mit Banner/Filtern/Empfehlungen/Filmreihen/Saison, Player mit "Ähnliche Titel", Watchlist, Statistiken, Watch-Room, Live TV (Sender-Übersicht, Live-Player, Guide) (reiner Viewer, keine Verwaltungsfunktionen).
- `admin/src/pages` — Dashboard, Bibliotheken (inkl. Genre/Beschreibung/Trailer-Bearbeitung), Filmreihen (Umbenennen), Sender (Anlegen/Bearbeiten/Löschen), Nutzer, Einstellungen (Management-only, per JWT `isAdmin`-Check abgesichert).

## Bekannte Grenzen (MVP)

- Kein Multi-Bitrate-Adaptive-Streaming (HLS-Playlists), Transcoding ist ein einzelner fMP4-Stream.
- Kein Online-Metadaten-Abgleich gegen eine externe Datenbank (TMDB o.ä.) — Titel/Genre/Beschreibung kommen aus eingebetteten Datei-Tags, wenn vorhanden, sonst aus Dateinamen-/Ordner-Heuristik, plus manueller Admin-Pflege. Die Filmreihen-Erkennung ist entsprechend eine Heuristik, kein Abgleich gegen echte Franchise-IDs — sie greift zuverlässig bei konsistent benannten/getaggten Dateien, kann aber bei stark uneinheitlicher Benennung (z.B. Titel ohne gemeinsamen Namensteil oder ohne Sequel-Nummer) danebenliegen; per Hand im Management korrigierbar.
- Serien werden wie Filme als einzelne `MediaItem`s behandelt (keine Staffel/Episoden-Hierarchie).
- "Gemeinsam schauen" synchronisiert per Polling (alle ~3s), kein Echtzeit-WebSocket — für entspanntes gemeinsames Schauen ausreichend, aber nicht framegenau.
- Kollaboratives Filtern und saisonale Vorschläge brauchen genug Daten (mehrere Nutzer mit Wiedergabeverlauf bzw. thematisch passende Titel), um sinnvoll zu greifen; auf einer frischen/kleinen Instanz fallen sie automatisch auf Genre- bzw. "zuletzt hinzugefügt"-Vorschläge zurück.
- Live-TV-Sender sind zustandslos berechnet — kein Vor-/Zurückspulen (wie echtes Fernsehen). Fehlt bei einem Titel eine gültige `durationSec` (ffprobe konnte sie nicht lesen), wird für die Sendeplan-Berechnung eine Platzhalterlänge (90 Min.) angenommen, bis der Wert nachträglich vorliegt (z.B. nach erneutem Scan mit funktionierendem `ffprobe`).
