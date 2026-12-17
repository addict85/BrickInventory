# Sourced by setup-secrets.sh and check-image.sh in the folder with compose.yaml. They must
# write the secrets exactly where compose.yaml mounts them: SECRETS_DIR (or GEHEIMNIS_ORDNER)
# from the environment or .env, else ./secrets.

. "$(dirname "$0")/env-setting.sh"

# The host folder of the Docker secrets. Without a setting, an installation from before the
# English name still has only ./geheimnisse. It stays where it is, because an operator's own
# compose file may mount it by that path; SECRETS_DIR in .env points compose.yaml at it.
secrets_dir() {
  dir=$(setting SECRETS_DIR GEHEIMNIS_ORDNER "")
  if [ -n "$dir" ]; then
    printf '%s\n' "$dir"
    return 0
  fi
  if [ -e geheimnisse ] && [ -e secrets ]; then
    echo "[secrets] ERROR: both ./secrets and ./geheimnisse exist; compose.yaml reads ./secrets." >&2
    echo "[secrets]   Keep the folder with the current passwords and remove the other; to keep" >&2
    echo "[secrets]   ./geheimnisse put SECRETS_DIR=./geheimnisse into $ENV_FILE (UPGRADE.md#secrets-ordner)." >&2
    return 1
  fi
  if [ -d geheimnisse ]; then
    # Appended through >> instead of rewritten: .env keeps owner and permissions; a new one is
    # created for the owner only, as .env may hold passwords.
    if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then echo >> "$ENV_FILE"; fi
    (umask 077 && echo "SECRETS_DIR=./geheimnisse" >> "$ENV_FILE")
    echo "[secrets] ./geheimnisse stays; SECRETS_DIR=./geheimnisse written to $ENV_FILE (UPGRADE.md#secrets-ordner)." >&2
    printf '%s\n' ./geheimnisse
    return 0
  fi
  printf '%s\n' ./secrets
}
