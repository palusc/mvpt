# movpot

Selbst gehosteter Medienserver im Netflix-Stil: Filme & Serien streamen, Mediathek (ARD/ZDF/arte …), Live-TV/IPTV, Watch Party, Profile mit PIN. Ein Container, läuft auf NAS, Raspberry Pi, Mini-PC oder VPS (amd64 & arm64).

- **Viewer** unter `/` – schauen, suchen, merken
- **Management** unter `/admin` – Bibliotheken, Uploads, Konten, Einstellungen

> **Mit Claude einrichten:** Gib Claude den Link zu diesem Repo und sag „richte movpot ein“ – [`CLAUDE.md`](CLAUDE.md) enthält alles, was dafür nötig ist.

## Schnellstart (Docker)

```bash
git clone https://github.com/palusc/mvpt.git movpot && cd movpot
bash setup-docker.sh
```

Das Skript fragt nach Medienordner und Port, erzeugt ein Geheimnis und startet den Container. Danach:

| | Adresse |
| --- | --- |
| Viewer | `http://<server-ip>:1101/` |
| Management | `http://<server-ip>:1101/admin` – beim ersten Besuch Admin-Konto anlegen |

Manuell: `cp .env.example .env && docker compose up -d --build`

## NAS (Synology, QNAP, Unraid …)

Auf dem NAS wird nichts gebaut – es wird nur das fertige Image geladen. Per SSH oder im Terminal des NAS:

```bash
mkdir -p /volume1/docker/movpot && cd /volume1/docker/movpot
curl -fsSL https://raw.githubusercontent.com/palusc/mvpt/main/docker-compose.nas.yml -o docker-compose.yml
docker compose up -d
```

Dann `http://<nas-ip>:1101/admin` öffnen. Bereits vorhandene Filme des NAS bindet man vorher in `docker-compose.yml` bei `volumes` ein (Zeile `/volume1/video:/media/nas:ro` aktivieren, Pfad anpassen) und wählt sie danach im Admin unter **Bibliotheken → Ordner wählen** aus. Uploads aus dem Browser landen im Ordner `media` neben der Compose-Datei. Update: `docker compose pull && docker compose up -d`.

> **Wichtig (einmalig für den Repo-Besitzer):** GitHub → Profil → Packages → `mvpt` → Package settings → Change visibility → **Public**, sonst kann das NAS das Image nicht laden.
> Nicht „Projekt aus Git-URL erstellen“ in der NAS-Oberfläche nutzen – das braucht `git` im NAS und scheitert dort.

## Medien hinzufügen

Beim ersten Start entstehen die Ordner **Filme** und **Serien**. Im Management unter **Bibliotheken → Medien hochladen** Dateien oder Ordner hineinziehen – Filme landen in `Filme`, Episoden (`Show.S01E02.mkv`) in `Serien/Show/Staffel 01`. Alternativ Dateien per Netzwerkfreigabe ablegen und **Scannen** drücken. Uploads laufen im Hintergrund weiter.

## Aktualisieren

```bash
bash scripts/update.sh
```

Sichert die Datenbank, holt die neue Version, baut neu und wartet auf den Start. Die Version steht im Admin-Dashboard.

<details>
<summary><b>Entwicklung (ohne Docker)</b></summary>

Node.js 22 und `ffmpeg` nötig. Immer im Repo-Hauptordner ausführen:

```bash
npm install
npm run dev        # baut Viewer + Management, startet den Server auf :1101
npm run lint       # TypeScript-Prüfung aller Pakete
```

</details>

<details>
<summary><b>Umgebungsvariablen</b></summary>

| Variable | Standard | Zweck |
| --- | --- | --- |
| `MOVPOT_PORT` | `1101` | Port am Host |
| `MEDIA_DIR` | `./media` | Medienordner auf dem Host |
| `JWT_SECRET` | zufällig | Hält Logins über Neustarts gültig |
| `SITE_NAME` | – | Instanzname |
| `ADMIN_USERNAME` / `ADMIN_PASSWORD` | – | Admin ohne Ersteinrichtung im Browser |
| `AUTO_SCAN_MINUTES` | `0` | Automatisch neu einlesen |
| `MAX_UPLOAD_GB` | `10` | Größenlimit pro Upload |
| `TRUST_PROXY` | lokale Netze | Hinter Reverse Proxy (Traefik, Caddy, NPM) |
| `DISABLE_DEMO_SEED` | `true` | Keine Demo-Titel anlegen |
| `DISABLE_IPTV_SEED` | `false` | Keine deutsche Senderliste importieren |

</details>

<details>
<summary><b>Passwort vergessen</b></summary>

```bash
docker compose exec movpot node /app/scripts/admin-recover.mjs --password NEUES-PASSWORT
docker compose exec movpot node /app/scripts/admin-recover.mjs --fresh   # alles zurücksetzen
```

Ohne Docker: `npm run admin-recover -- --password NEUES-PASSWORT`

</details>

<details>
<summary><b>Weitere Installationswege & Doku</b></summary>

- [`docs/CLI.md`](docs/CLI.md) – per SSH auf einem Home-Server mit eigener Domain (Caddy / Cloudflare-Tunnel)
- [`docs/OPTIMIZER.md`](docs/OPTIMIZER.md) – Medien platzsparend neu encodieren (VMAF)
- Fertiges Image: `ghcr.io/palusc/mvpt:latest` (siehe Kommentar in `docker-compose.yml`)

</details>

<details>
<summary><b>Features</b></summary>

- Direct Play oder Server-Transcoding (ffmpeg, Hardware-Beschleunigung), Tonspuren & Untertitel
- Filmreihen-Erkennung, Empfehlungen, Merkliste, Fortsetzen, Zufallswahl
- Mediathek-Suche mit folgbaren Sendungen, IPTV (deutsche Senderliste ab Werk), Sender-Zapping & Favoriten
- Watch Party mit Chat und synchroner Wiedergabe
- Ansicht pro Gerät: Automatisch / Laptop / Handy / Fernseher
- Fotos, Playlists, PWA-Installation

</details>

## Stack

Node.js 22 · Express · Prisma/SQLite · React + Vite · ffmpeg · Docker
