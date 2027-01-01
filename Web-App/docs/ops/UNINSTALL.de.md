# Den Server entfernen

*Deutsch · [English](UNINSTALL.md)*

Was der Server hat, liegt an drei Orten: Container und Images in Docker, die Ordner neben `compose.yaml` und
das Wurzelzertifikat auf deinen Geräten. **Wer die Ordner löscht, löscht die Sammlung endgültig.**

## 1. Behalten, was du brauchst

Jedes Konto kann seine Daten in der Web-App unter *Mehr → Import und Export* exportieren. Für eine
vollständige Kopie:

```bash
sh scripts/ops/backup.sh      # ./backups, verschlüsselt für die Empfänger in backup-recipients.txt
```

Ohne den privaten age-Schlüssel und den Datenschlüssel (`secrets/data_key`, ältere Installationen
`keys/data-key`) ist die Sicherung unlesbar oder unvollständig: beide aufbewahren, getrennt von der Sicherung.

## 2. Container anhalten und entfernen

Im Ordner mit `compose.yaml`:

```bash
docker compose down --volumes --remove-orphans   # Container und Netze
docker image ls 'addict85/brickinventory*'       # dann: docker image rm <id>
```

`--volumes` rührt die Sammlung nicht an: Datenbank und Dateien liegen in den Ordnern von Schritt 3.

## 3. Ordner löschen

| Ordner (Variable in `.env`) | Inhalt |
| --- | --- |
| `./pgdata18` (`PG_DATA_DIR`), früher auch `./pgdata` | Datenbank |
| `./data` (`APP_DATA_DIR`) | Bilder, Anleitungen, Gutscheine |
| `./secrets` (`SECRETS_DIR`), `./keys` (`DATA_KEY_DIR`) | Passwörter, Datenschlüssel |
| `./caddy`, nur aus Fassungen vor 2.7 | Zertifikate und der Schlüssel der früheren eigenen CA |
| `./backups`, `./backup-recipients.txt`, `.env` | Sicherungen, Einstellungen |

Schau zuerst in `.env`: Die Ordner können anderswo liegen. Sie gehören verschiedenen Benutzern, das Löschen
braucht darum `sudo`. Steht `backup.sh` in der crontab, entferne auch diese Zeile (`crontab -e`).

## 4. Wurzelzertifikat von den Geräten entfernen

Nur wenn du `ca.crt` installiert hast (nicht mit einem öffentlichen Zertifikat). Mach es auch, wenn der Server schon weg
ist: Nur dieser Teil bleibt auf fremden Geräten zurück.

| Gerät | Wo |
| --- | --- |
| Android | *Einstellungen → Sicherheit → Verschlüsselung und Anmeldedaten → Nutzeranmeldedaten* oder *Vertrauenswürdige Anmeldedaten → Nutzer* |
| iPhone, iPad | *Einstellungen → Allgemein → VPN und Geräteverwaltung* → das Profil → *Profil entfernen* |
| Windows | `certmgr.msc` → *Vertrauenswürdige Stammzertifizierungsstellen → Zertifikate* |
| macOS | *Schlüsselbundverwaltung* → *System* oder *Anmeldung* → Zertifikat löschen |
| Firefox | *Einstellungen → Datenschutz & Sicherheit → Zertifikate anzeigen → Zertifizierungsstellen* |

Die Menünamen unterscheiden sich je nach Fassung. Bis Fassung 2.6 kam das Zertifikat aus dem Skript `setup-ca.sh`, später aus deiner
eigenen Zertifizierungsstelle; es trägt den dort vergebenen Namen.

## 5. App und Anbieter

- Android-App deinstallieren; ihre Daten auf dem Telefon gehen mit.
- API-Schlüssel bei Rebrickable, BrickLink, Brick Owl und Brickset löschen, wenn nichts anderes sie braucht.
- Leitet ein Router Port 80 oder 443 auf den Server weiter, die Regel entfernen, dazu den DNS-Eintrag.
