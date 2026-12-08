#!/bin/sh
# Takes the app, Caddy and PostgreSQL images only as signature-checked digests: a tag can be
# moved on Docker Hub, a digest cannot. compose.yaml does not start without BRICK_IMAGE,
# CADDY_IMAGE and POSTGRES_IMAGE (UPGRADE.md#image-digest).
#
#   sh scripts/check-image.sh     (in the folder with compose.yaml; tag from BRICK_TAG, default latest)
#
# First installation and every update: this script, then `docker compose up -d`.
set -eu

ENV_DATEI="${ENV_DATEI:-.env}"
REPO=addict85/brickinventory
CADDY_REPO=addict85/brickinventory-caddy
POSTGRES_REPO=addict85/brickinventory-postgres
IDENTITY='https://github.com/addict85/BrickInventory/.github/workflows/docker-publish.yml@refs/heads/main'
ISSUER='https://token.actions.githubusercontent.com'

from_env() {
  [ -f "$ENV_DATEI" ] || return 0
  sed -n "s/^$1=//p" "$ENV_DATEI" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

tag=$(from_env BRICK_TAG)
tag="${tag:-latest}"
if ! command -v cosign >/dev/null 2>&1; then
  echo "[image] cosign is missing. Install it (package manager or https://github.com/sigstore/cosign/releases)," >&2
  echo "        then call again. Without the check: UPGRADE.md#image-digest." >&2
  exit 1
fi

# cosign resolves the tag itself and names the checked digest; exactly that one is taken,
# no second resolution that could differ by now.
verify() {
  echo "[image] checking the signature of $1:$tag …" >&2
  if ! output=$(cosign verify "$1:$tag" --certificate-identity "$IDENTITY" --certificate-oidc-issuer "$ISSUER"); then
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

# Check all first, then write all: no half state in .env.
app=$(verify "$REPO") || exit 1
caddy=$(verify "$CADDY_REPO") || exit 1
postgres=$(verify "$POSTGRES_REPO") || exit 1

# Through cat instead of mv: .env keeps owner and permissions.
{ [ -f "$ENV_DATEI" ] && grep -v -e '^BRICK_IMAGE=' -e '^CADDY_IMAGE=' -e '^POSTGRES_IMAGE=' "$ENV_DATEI" || true
  echo "BRICK_IMAGE=$app"; echo "CADDY_IMAGE=$caddy"; echo "POSTGRES_IMAGE=$postgres"; } > "$ENV_DATEI.new"
cat "$ENV_DATEI.new" > "$ENV_DATEI"
rm -f "$ENV_DATEI.new"
echo "[image] checked and written to $ENV_DATEI: BRICK_IMAGE=$app"
echo "[image] checked and written to $ENV_DATEI: CADDY_IMAGE=$caddy"
echo "[image] checked and written to $ENV_DATEI: POSTGRES_IMAGE=$postgres"
# An update may need a new secret (last db_jobs_password, UPGRADE.md#jobsrolle);
# compose.yaml does not start without the file. Existing ones stay.
SECRETS="${GEHEIMNIS_ORDNER:-./geheimnisse}"
if [ -d "$SECRETS" ] && { [ ! -s "$SECRETS/db_system_password" ] || [ ! -s "$SECRETS/db_system_web_password" ] ||
  [ ! -s "$SECRETS/db_jobs_password" ]; }; then
  sh "$(dirname "$0")/setup-secrets.sh"
fi
docker compose pull postgres db-rolle db-grants schluessel daten-rechte migration app jobs caddy-rechte caddy
echo "[image] done. Start or update: docker compose up -d"
