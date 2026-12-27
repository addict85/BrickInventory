# System requirements

What a host needs to run BrickInventory with Docker Compose. The numbers come from the limits in
[`compose.yaml`](../../compose.yaml) and the images ([`Dockerfile`](../../Dockerfile),
[`Dockerfile.postgres`](../../Dockerfile.postgres), [`Dockerfile.caddy`](../../Dockerfile.caddy));
they are upper bounds per container, not measured consumption.

## Summary

| | Minimum | Recommended |
| --- | --- | --- |
| CPU | 64-bit, 2 cores (`linux/amd64` or `linux/arm64`) | 4 cores |
| RAM | 4 GB (the defaults are sized for a Raspberry Pi 4 with 4 GB) | 8 GB for many accounts or large collections |
| Disk | 30 GB free | 60 GB or more, on an SSD |
| Software | Docker Engine with the Compose v2 plugin (`docker compose`) | the same; `cosign` is optional, `scripts/ops/check-image.sh` otherwise runs it as a container |
| Network | outbound HTTPS to the data sources ([THIRD-PARTY-DATA.md](../../../docs/THIRD-PARTY-DATA.md)); inbound 443 (and 80 for Let's Encrypt) | |

## Platforms

| Platform | Status |
| --- | --- |
| `linux/amd64` (PC, server, NAS, x86 cloud) | built and published for every release; CI runs on it |
| `linux/arm64` (Raspberry Pi 3/4/5 and Zero 2 W with a **64-bit** OS, Apple Silicon, ARM servers) | built and published natively on an ARM runner for every release |
| 32-bit ARM (`armv7`) | **not supported**: no `sharp` build for Alpine (musl) on armv7 |
| Windows / macOS hosts | through Docker Desktop (Linux containers); not tested by the project |

Base images: `node:26-alpine` (app and jobs), `postgres:18-alpine` (database, plus the role script),
`caddy` (TLS proxy), all pinned by digest.

Android app: Android 11 (API 30) or newer. Browsers: a current Chrome, Edge, Firefox or Safari; the
UI needs ES modules, Trusted Types where available and service workers for the offline start.

## Memory and CPU per service

Limits from `compose.yaml`; the ones with a variable can be changed in `.env`.

| Service | Memory limit | CPU limit | Runs |
| --- | --- | --- | --- |
| `postgres` | 1 GB (`DB_MEM_LIMIT`) | 2 (`DB_CPUS`) | always |
| `app` (web) | 1 GB (`APP_MEM_LIMIT`) | 2 (`APP_CPUS`) | always |
| `jobs` | 1 GB (`JOBS_MEM_LIMIT`) | 1.5 (`JOBS_CPUS`) | always |
| `caddy` | 256 MB (`CADDY_MEM_LIMIT`) | 1 (`CADDY_CPUS`) | always (unless `CADDY_ENABLED=0`) |
| `migration` | 512 MB (`MIGRATION_MEM_LIMIT`) | 1 | at start, then ends |
| `db-roles`, `db-grants` | 128 MB | 0.5 | at start, then end |
| `keys`, `data-permissions`, `caddy-permissions` | 64 MB | 0.5 | at start, then end |

The long-running services together may use up to about 3.3 GB; in practice they stay well below
their limits. PostgreSQL runs with `shared_buffers=128MB` and `max_connections=200`. Password
hashing (argon2id, 64 MiB per hash) is the largest single memory user during sign-ins; the number
of parallel hashes follows the CPU quota (`BCRYPT_WORKERS`).

## Disk

| What | Where (default) | Bound |
| --- | --- | --- |
| Images of app, PostgreSQL and Caddy, per version kept (`docker image ls` shows the size) | Docker | `docker image prune` after updates |
| Database (collection, catalog, price history) | `PG_DATA_DIR` (`./pgdata18`) | catalog of all sets and parts plus price history; `PRICE_HISTORY_KEEP_DAYS` (1095) trims, and prices older than 90 days thin out to one a week |
| Image cache | `APP_DATA_DIR` (`./data`) | `IMAGE_CACHE_MAX_MB` (2048) |
| Uploaded files (own instructions, voucher PDFs) | `APP_DATA_DIR` | `UPLOAD_TOTAL_MB` (20480), per account `UPLOAD_QUOTA_MB` (2048) |
| Downloaded instruction PDFs | `APP_DATA_DIR` | no fixed bound; grows with the number of distinct sets in all collections |
| Catalog import (Rebrickable CSV) | temporary | `inventory_parts.csv.gz` is about 30 MB packed, about 1 GB unpacked during the import |
| Backups | `scripts/ops/backup.sh` target | one database dump plus `data/` per run; keep them on another disk |
| Logs | Docker (`local` driver) | 5 × 10 MB per container |

The 30 GB minimum is a planning value, not a measurement: images, the unpacked catalog import, the
full image cache and a moderate collection with instructions. The upload limit alone allows 20 GB,
so size the disk to what the users will upload, and watch `df` and the admin monitoring.

## Not required

- No GPU, no separate cache server, no message broker: the job queue lives in PostgreSQL.
- No public address, unless shares are opened from outside or Let's Encrypt is used
  ([`docs/SECURITY-DESIGN.md`](../../../docs/SECURITY-DESIGN.md), "Share: server on the internet").
