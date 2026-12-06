# Sourced by backup.sh, restore.sh and rotate-data-key.sh in the folder with compose.yaml.
# They must find the key exactly where compose.yaml mounts it: DATA_KEY_DIR from the
# environment or .env, else ./keys; an install not yet moved still has ./schluessel and
# the file names from before the English rename (UPGRADE.md#schluessel-ordner).

# The host folder of the data key.
data_key_dir() {
  dir="${DATA_KEY_DIR:-}"
  if [ -z "$dir" ] && [ -f "${ENV_DATEI:-.env}" ]; then
    dir=$(sed -n 's/^DATA_KEY_DIR=//p' "${ENV_DATEI:-.env}" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")
  fi
  if [ -z "$dir" ]; then
    dir=./keys
    [ -e keys/data-key ] || [ ! -e schluessel/datenschluessel ] || dir=./schluessel
  fi
  printf '%s\n' "$dir"
}

# The current key file in that folder; the old name only while the new one is missing.
data_key_file() {
  if [ ! -e "$1/data-key" ] && [ -e "$1/datenschluessel" ]; then
    printf '%s\n' "$1/datenschluessel"
  else
    printf '%s\n' "$1/data-key"
  fi
}
