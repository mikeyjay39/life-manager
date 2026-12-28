# Sourced, not run. Reads the settings from .prod.env and sets up the rclone remote.
# The caller supplies ENV_FILE and log_failure.

# Not exported before export_remote_settings, so that a child process does not get
# the R2 values.
declare -A settings

# Does not source the file, because it is not a shell script.
# A file that is absent or locked by git-crypt gives no value.
read_setting() {
  sed -n "s/^$1=//p" "$ENV_FILE" 2>/dev/null | tail -n 1
}

# Usage: read_settings <setting name>...
read_settings() {
  local name complete=true
  for name in "$@"; do
    settings[$name]="$(read_setting "$name")"
    if [[ -z "${settings[$name]}" ]]; then
      log_failure "reason=setting_missing variable=$name"
      complete=false
    fi
  done
  [[ "$complete" == true ]]
}

# The secrets go in the environment, never in command arguments.
export_remote_settings() {
  export RCLONE_CONFIG=/dev/null
  export RCLONE_CONFIG_R2_TYPE=s3
  export RCLONE_CONFIG_R2_PROVIDER=Cloudflare
  export RCLONE_CONFIG_R2_REGION=auto
  export RCLONE_CONFIG_R2_NO_CHECK_BUCKET=true
  export RCLONE_CONFIG_R2_ACCESS_KEY_ID="${settings[BACKUP_R2_ACCESS_KEY_ID]}"
  export RCLONE_CONFIG_R2_SECRET_ACCESS_KEY="${settings[BACKUP_R2_SECRET_ACCESS_KEY]}"
  export RCLONE_CONFIG_R2_ENDPOINT="${RCLONE_CONFIG_R2_ENDPOINT:-https://${settings[BACKUP_R2_ACCOUNT_ID]}.r2.cloudflarestorage.com}"
  # One PUT for each file, so that the ETag is the MD5 of the file.
  export RCLONE_CONFIG_R2_UPLOAD_CUTOFF=5G
  export BACKUP_REMOTE="${BACKUP_REMOTE:-r2:${settings[BACKUP_R2_BUCKET]}}"
}
