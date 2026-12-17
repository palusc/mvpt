# Installation per CLI (SSH + eigene Domain)

Alternative zu Docker: Die CLI richtet movpot per SSH auf einem Home-Server ein, inkl. HTTPS-Domain (Caddy oder Cloudflare-Tunnel).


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
