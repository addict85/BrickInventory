# Sourced by setup-secrets.sh and check-image.sh in the folder with compose.yaml. They must
# write the secrets exactly where compose.yaml mounts them: SECRETS_DIR (or GEHEIMNIS_ORDNER)
# from the environment or .env, else ./secrets.

. "$(dirname "$0")/env-setting.sh"

# The host folder of the Docker secrets. Without a setting, an installation from before the
# English name still has only ./geheimnisse; compose.yaml would then look in an empty
# ./secrets and refuse to start, so the folder is renamed once. A rename on the same file
# system keeps owner and permissions of folder and files; it never copies.
secrets_dir() {
  dir=$(setting SECRETS_DIR GEHEIMNIS_ORDNER "")
  if [ -n "$dir" ]; then
    printf '%s\n' "$dir"
    return 0
  fi
  if [ -e geheimnisse ] && [ -e secrets ]; then
    echo "[secrets] ERROR: both ./secrets and ./geheimnisse exist; compose.yaml reads ./secrets." >&2
    echo "[secrets]   Keep the folder with the current passwords as ./secrets and remove the other," >&2
    echo "[secrets]   or put SECRETS_DIR=./geheimnisse into $ENV_FILE (UPGRADE.md#secrets-ordner)." >&2
    return 1
  fi
  if [ -d geheimnisse ] && [ ! -e secrets ]; then
    if ! mv geheimnisse secrets; then
      echo "[secrets] ERROR: ./geheimnisse could not be renamed to ./secrets." >&2
      echo "[secrets]   Rename it by hand or put SECRETS_DIR=./geheimnisse into $ENV_FILE (UPGRADE.md#secrets-ordner)." >&2
      return 1
    fi
    echo "[secrets] ./geheimnisse renamed to ./secrets, owner and permissions unchanged (UPGRADE.md#secrets-ordner)." >&2
  fi
  printf '%s\n' ./secrets
}
