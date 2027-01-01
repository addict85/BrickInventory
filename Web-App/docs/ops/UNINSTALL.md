# Removing the server

*[Deutsch](UNINSTALL.de.md) · English*

Everything the server has lies in three places: containers and images in Docker, the folders next to
`compose.yaml`, and the root certificate on your devices. **Deleting the folders deletes the collection for
good.**

## 1. Keep what you need

Each account can export its data in the web app under *More → Import and export*. For a complete copy:

```bash
sh scripts/ops/backup.sh      # ./backups, encrypted for the recipients in backup-recipients.txt
```

Without the private age key and the data key (`secrets/data_key`, older installations `keys/data-key`) the
backup is unreadable or incomplete: keep both, apart from the backup.

## 2. Stop and remove the containers

In the folder with `compose.yaml`:

```bash
docker compose down --volumes --remove-orphans   # containers and networks
docker image ls 'addict85/brickinventory*'       # then: docker image rm <id>
```

`--volumes` does not touch the collection: database and files lie in the folders of step 3.

## 3. Delete the folders

| Folder (variable in `.env`) | Content |
| --- | --- |
| `./pgdata18` (`PG_DATA_DIR`), older also `./pgdata` | database |
| `./data` (`APP_DATA_DIR`) | images, instructions, vouchers |
| `./secrets` (`SECRETS_DIR`), `./keys` (`DATA_KEY_DIR`) | passwords, data key |
| `./caddy`, only from versions before 2.7 | certificates and the key of the former own CA |
| `./backups`, `./backup-recipients.txt`, `.env` | backups, settings |

Look into `.env` first: the folders may lie elsewhere. They belong to different users, so deleting needs
`sudo`. If you added `backup.sh` to the crontab, remove that line too (`crontab -e`).

## 4. Remove the root certificate from the devices

Only if you installed `ca.crt` (not with a public certificate). Do this even if the server is gone; it is the
only part that stays on other people's devices.

| Device | Where |
| --- | --- |
| Android | *Settings → Security → Encryption & credentials → User credentials* or *Trusted credentials → User* |
| iPhone, iPad | *Settings → General → VPN & Device Management* → the profile → *Remove Profile* |
| Windows | `certmgr.msc` → *Trusted Root Certification Authorities → Certificates* |
| macOS | *Keychain Access* → *System* or *login* → delete the certificate |
| Firefox | *Settings → Privacy & Security → View Certificates → Authorities* |

The menu names differ between versions. Until version 2.6 the certificate came from the script `setup-ca.sh`, later from your own
certificate authority; its name is the one given there.

## 5. App and providers

- Uninstall the Android app; its data on the phone goes with it.
- Delete the API keys at Rebrickable, BrickLink, Brick Owl and Brickset if nothing else uses them.
- If a router forwards port 80 or 443 to the server, remove the rule, and the DNS entry with it.
