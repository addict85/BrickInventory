#!/bin/sh
# Takes the app image only as a signature-checked digest: a tag can be moved on Docker Hub, a
# digest cannot. compose.yaml does not start without BRICK_IMAGE (UPGRADE.md#image-digest);
# PostgreSQL's official image is pinned by digest in compose.yaml itself.
#
#   sh scripts/ops/check-image.sh     (in the folder with compose.yaml; tag from BRICK_TAG, default latest)
#
# First installation and every update: this script, then `docker compose up -d`.
# An image older than the installed one is refused: a signature stays valid for ever, so a tag moved back to
# an old release would pass, and the database does not go back with it. On purpose: --allow-downgrade.
set -eu

ALLOW_DOWNGRADE=no
[ "${1:-}" != "--allow-downgrade" ] || ALLOW_DOWNGRADE=yes

REPO=addict85/brickinventory
POSTGRES_REPO=addict85/brickinventory-postgres
IDENTITY='https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main'
ISSUER='https://token.actions.githubusercontent.com'
# cosign v3.1.4 from its own registry, for machines without the program (many NAS systems do not package it).
# Pinned by digest: the program that checks signatures must not follow a tag that can be moved.
COSIGN_IMAGE="${COSIGN_IMAGE:-ghcr.io/sigstore/cosign/cosign@sha256:0f06154836d2de34f887a5c273506d52ca43edaa1d9e53e6510fa78a48f69c2d}"

. "$(dirname "$0")/secrets-location.sh"
. "$(dirname "$0")/data-key-location.sh"
from_env() { env_file_value "$1"; }
# Before anything is written: a folder conflict stops the update with .env unchanged.
SECRETS=$(secrets_dir)
keep_legacy_key_dir

tag=$(from_env BRICK_TAG)
tag="${tag:-latest}"
if command -v cosign >/dev/null 2>&1; then
  run_cosign() { cosign "$@"; }
elif command -v docker >/dev/null 2>&1; then
  echo "[image] cosign is not installed; using its container image, pinned by digest." >&2
  run_cosign() {
    docker run --rm --cap-drop ALL --security-opt no-new-privileges \
      -e HTTPS_PROXY -e HTTP_PROXY -e NO_PROXY "$COSIGN_IMAGE" "$@"
  }
else
  echo "[image] docker and cosign are missing on this machine. Install Docker (https://docs.docker.com/engine/install/)" >&2
  echo "        and call again; cosign then runs as a container. More: UPGRADE.md#image-digest." >&2
  exit 1
fi

# cosign resolves the tag itself and names the checked digest; exactly that one is taken,
# no second resolution that could differ by now.
verify() {
  echo "[image] checking the signature of $1:$tag …" >&2
  if ! output=$(run_cosign verify "$1:$tag" --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"); then
    echo "[image] signature check for $1:$tag failed; nothing changed." >&2
    return 1
  fi
  digest=$(printf '%s\n' "$output" | grep -o '"docker-manifest-digest": *"sha256:[0-9a-f]\{64\}"' \
    | sed 's/.*"\(sha256:[0-9a-f]*\)"$/\1/' | sort -u)
  if [ "$(printf '%s\n' "$digest" | grep -c '^sha256:')" != 1 ]; then
    echo "[image] $1: expected exactly one checked digest, found: ${digest:-none}; nothing changed." >&2
    return 1
  fi
  printf '%s@%s\n' "$1" "$digest"
}

# compat: own-postgres-image - an operator's own compose.yaml from before the roles moved into the app image still
# runs the database and the role script from our PostgreSQL image, and must get the one of this release.
own_postgres=no
if grep -q 'POSTGRES_IMAGE' compose.yaml 2>/dev/null; then own_postgres=yes; fi

# Check all first, then write all: no half state in .env.
app=$(verify "$REPO") || exit 1
postgres=""
if [ "$own_postgres" = yes ]; then postgres=$(verify "$POSTGRES_REPO") || exit 1; fi

# "<release> <build time>" of an image, empty if it cannot be read (not pulled, built before the file existed).
version_of() {
  docker run --rm --network none --entrypoint cat "$1" dist/version.json 2>/dev/null | tr -d '\n' \
    | sed -n 's/.*"release": *"\([0-9][0-9.]*\)".*"built": *"\([0-9TZ:.-]*\)".*/\1 \2/p'
}
# older A B: is version A before version B? The release decides, for equal ones the build time.
older() {
  [ "$1" != "$2" ] || return 1
  if [ "${1% *}" = "${2% *}" ]; then first=$(printf '%s\n%s\n' "${1#* }" "${2#* }" | sort | head -n 1); [ "$first" = "${1#* }" ]
  else [ "$(printf '%s\n%s\n' "${1% *}" "${2% *}" | sort -V | head -n 1)" = "${1% *}" ]; fi
}
installed=$(from_env BRICK_IMAGE)
old=''
if [ -n "$installed" ] && [ "$installed" != "$app" ] && docker image inspect "$installed" >/dev/null 2>&1; then
  old=$(version_of "$installed")
fi
docker pull -q "$app" >/dev/null
new=$(version_of "$app")
if [ -n "$old" ] && [ -n "$new" ] && older "$new" "$old"; then
  echo "[image] $REPO:$tag is OLDER than the installed image: ${new% *} (${new#* }) instead of ${old% *} (${old#* })." >&2
  if [ "$ALLOW_DOWNGRADE" = no ]; then
    echo "[image] Nothing changed. If you did not ask for an old version, the tag may have been moved: do not install it." >&2
    echo "        On purpose: --allow-downgrade, and restore a backup from that version (restore.sh)." >&2
    exit 1
  fi
fi

# Through cat instead of mv: .env keeps owner and permissions.
{ [ -f "$ENV_FILE" ] && grep -v -e '^BRICK_IMAGE=' -e '^POSTGRES_IMAGE=' "$ENV_FILE" || true
  echo "BRICK_IMAGE=$app"; [ -z "$postgres" ] || echo "POSTGRES_IMAGE=$postgres"; } > "$ENV_FILE.new"
cat "$ENV_FILE.new" > "$ENV_FILE"
rm -f "$ENV_FILE.new"
echo "[image] checked and written to $ENV_FILE: BRICK_IMAGE=$app"
[ -z "$postgres" ] || echo "[image] checked and written to $ENV_FILE: POSTGRES_IMAGE=$postgres"
# An update may need a new secret (last db_system_jobs_password, UPGRADE.md#jobs-systemrolle);
# compose.yaml does not start without the file. Existing ones stay.
if [ -d "$SECRETS" ] && { [ ! -s "$SECRETS/db_system_password" ] || [ ! -s "$SECRETS/db_system_web_password" ] ||
  [ ! -s "$SECRETS/db_jobs_password" ] || [ ! -s "$SECRETS/db_system_jobs_password" ]; }; then
  sh "$(dirname "$0")/setup-secrets.sh"
fi
docker compose pull
# compose.yaml and the scripts come from the repository and must fit the images.
files=$(sed -n 's/^  "version": *"\([0-9.]*\)".*/\1/p' package.json 2>/dev/null | head -n 1)
if [ -n "$files" ] && [ -n "$new" ] && [ "$files" != "${new% *}" ]; then
  echo "[image] ATTENTION: the files in this folder are version $files, the images ${new% *}. Before the start:" >&2
  echo "        git fetch --depth 1 origin tag v${new% *} && git checkout v${new% *}" >&2
  echo "        and run this script again (UPGRADE.md, “Update”)." >&2
fi
# The Caddy container of an earlier release keeps its ports and its address in the network until it is removed,
# and the new compose.yaml brings no HTTPS of its own: said before the start, not found out after it.
if ! grep -q '^  caddy:' compose.yaml 2>/dev/null && docker container inspect caddy-brickinventory >/dev/null 2>&1; then
  echo "[image] ATTENTION: Caddy is no longer part of BrickInventory. HTTPS now comes from your own reverse proxy;" >&2
  echo "        set it up first (README.md, “Reverse proxy”; UPGRADE.md#ohne-caddy). Then start with:" >&2
  echo "        docker compose up -d --remove-orphans" >&2
  exit 0
fi
echo "[image] done. Start or update: docker compose up -d"
