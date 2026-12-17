# Sourced by the scripts in the folder with compose.yaml. They read a setting where
# compose.yaml does (the environment, then .env), so both agree on paths and names.
# The German name from before the English rename still counts after the new one.
ENV_FILE="${ENV_FILE:-${ENV_DATEI:-.env}}"

# The last line NAME=… of .env, without surrounding quotes.
env_file_value() {
  [ -f "$ENV_FILE" ] || return 0
  sed -n "s/^$1=//p" "$ENV_FILE" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}

# setting NAME OLD_NAME DEFAULT (OLD_NAME may be empty)
# compat: env-renamed-variables
setting() {
  eval "value=\${$1:-}"
  if [ -z "$value" ] && [ -n "$2" ]; then eval "value=\${$2:-}"; fi
  [ -n "$value" ] || value=$(env_file_value "$1")
  if [ -z "$value" ] && [ -n "$2" ]; then value=$(env_file_value "$2"); fi
  printf '%s\n' "${value:-$3}"
}
