import { orcaMarkerText } from '../../../shared/branding/apimes-machine-names'
/** Leads PATH with the managed WSL CLI after startup files ran; an unusable CLI only warns. */
export const WSL_MANAGED_CLI_PATH_RESTORE = `if [ -n "\${APIMES_STUDIO_WSL_CLI_DIR:-}" ]; then
  if [ -x "$APIMES_STUDIO_WSL_CLI_DIR/\${APIMES_STUDIO_CLI_COMMAND:-}" ]; then
    export PATH="$APIMES_STUDIO_WSL_CLI_DIR\${PATH:+:$PATH}"
  else
    printf '${orcaMarkerText('Orca')} CLI unavailable: cannot run %s. Check WSL Windows-drive mount options.\\n' "$APIMES_STUDIO_WSL_CLI_DIR/\${APIMES_STUDIO_CLI_COMMAND:-}" >&2
  fi
fi`
