# Sourced by backup.sh, restore.sh and rotate-data-key.sh in the folder with compose.yaml.
# They must find the key exactly where compose.yaml mounts it: DATA_KEY_DIR from the
# environment or .env, else ./keys; an install not yet moved still has ./schluessel and
# the file names from before the English rename (UPGRADE.md#schluessel-ordner).

. "$(dirname "$0")/env-setting.sh"

# The host folder of the data key.
data_key_dir() {
  dir=$(setting DATA_KEY_DIR "" "")
  if [ -z "$dir" ]; then
    dir=./keys
    [ -e keys/data-key ] || [ ! -e schluessel/datenschluessel ] || dir=./schluessel
  fi
  printf '%s\n' "$dir"
}

# The host folder of the runtime data (APP_DATA_DIR, as compose.yaml mounts it).
app_data_dir() {
  setting APP_DATA_DIR "" ./data | sed -e 's#/*$##' -e 's#^\./##'
}

# The archive always names the folder data/, so a backup restores into any APP_DATA_DIR.
# A folder named otherwise needs GNU tar to rename it on the way.
# data_tar_rename FOLDER: the tar options for that, or an error.
data_tar_rename() {
  base=$(basename "$1")
  [ "$base" != data ] || return 0
  if ! tar --help 2>/dev/null | grep -q -- '--transform'; then
    echo "APP_DATA_DIR $1 is not named data and this tar cannot rename (GNU tar needed)." >&2
    return 1
  fi
  printf '%s\n' "$base"
}

# The current key file in that folder; the old name only while the new one is missing.
data_key_file() {
  if [ ! -e "$1/data-key" ] && [ -e "$1/datenschluessel" ]; then
    printf '%s\n' "$1/datenschluessel"
  else
    printf '%s\n' "$1/data-key"
  fi
}

# compose.yaml mounts ./keys unless DATA_KEY_DIR says otherwise, and the keys service refuses an
# empty ./keys while data exists. An install with only ./schluessel keeps it: written into .env
# once, like SECRETS_DIR for ./geheimnisse, so an own compose file mounting it still agrees.
# compat: data-key-old-file-names
keep_legacy_key_dir() {
  [ -z "$(setting DATA_KEY_DIR "" "")" ] || return 0
  { [ ! -e keys ] && [ -d schluessel ]; } || return 0
  if [ -s "$ENV_FILE" ] && [ -n "$(tail -c 1 "$ENV_FILE")" ]; then echo >> "$ENV_FILE"; fi
  (umask 077 && echo "DATA_KEY_DIR=./schluessel" >> "$ENV_FILE")
  echo "[keys] ./schluessel stays; DATA_KEY_DIR=./schluessel written to $ENV_FILE (UPGRADE.md#schluessel-ordner)." >&2
}
