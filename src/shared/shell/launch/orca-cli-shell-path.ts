// Login profiles can rebuild PATH; re-add Orca's CLI first and Orca's own agent copies last.
export const APIMES_STUDIO_CLI_POSIX_PATH_RESTORE = `if [ -n "\${APIMES_STUDIO_CLI_BIN_DIR:-}" ]; then
  case "\${PATH:-}" in
    "$APIMES_STUDIO_CLI_BIN_DIR"|"$APIMES_STUDIO_CLI_BIN_DIR":*) ;;
    *) export PATH="$APIMES_STUDIO_CLI_BIN_DIR\${PATH:+:$PATH}" ;;
  esac
fi
if [ -n "\${APIMES_STUDIO_MANAGED_AGENT_PATH:-}" ]; then
  case ":\${PATH:-}:" in
    *":$APIMES_STUDIO_MANAGED_AGENT_PATH:"*) ;;
    *) export PATH="\${PATH:+$PATH:}$APIMES_STUDIO_MANAGED_AGENT_PATH" ;;
  esac
fi`
