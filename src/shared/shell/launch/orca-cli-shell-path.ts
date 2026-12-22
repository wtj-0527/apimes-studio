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

// Fish equivalent of APIMES_STUDIO_CLI_POSIX_PATH_RESTORE; never uses bare fish_add_path (which mutates universal $fish_user_paths).
export const APIMES_STUDIO_CLI_FISH_PATH_RESTORE = `if set -q APIMES_STUDIO_CLI_BIN_DIR; and test -n "$APIMES_STUDIO_CLI_BIN_DIR"
  if not set -q PATH[1]; or test "x$PATH[1]" != "x$APIMES_STUDIO_CLI_BIN_DIR"
    set -l _apimes_studio_path_rest
    for _apimes_studio_path_entry in $PATH
      if test "x$_apimes_studio_path_entry" != "x$APIMES_STUDIO_CLI_BIN_DIR"
        set -a _apimes_studio_path_rest "$_apimes_studio_path_entry"
      end
    end
    set -gx PATH "$APIMES_STUDIO_CLI_BIN_DIR" $_apimes_studio_path_rest
  end
end
if set -q APIMES_STUDIO_MANAGED_AGENT_PATH
  for _apimes_studio_agent_dir in $APIMES_STUDIO_MANAGED_AGENT_PATH
    if test -n "$_apimes_studio_agent_dir"; and not contains -- "$_apimes_studio_agent_dir" $PATH
      set -gx PATH $PATH "$_apimes_studio_agent_dir"
    end
  end
end`
