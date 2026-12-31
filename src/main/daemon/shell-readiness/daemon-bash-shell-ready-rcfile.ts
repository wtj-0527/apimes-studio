import { BASH_CWD_REPORT_BLOCK } from '../../pty/shell-startup/shell-cwd-report'
import { getPosixOmpShellWrapper } from '../../pty/shell-startup/omp-shell-wrapper'
import { APIMES_STUDIO_CLI_POSIX_PATH_RESTORE } from '../../../shared/shell/launch/orca-cli-shell-path'
import { MANAGED_DATA_ACCOUNT_POSIX_RESTORE } from '../../../shared/shell/launch/agents/managed-data-account-shell'
import { getPosixCodexShellLaunchPreflight } from '../../../shared/shell/launch/agents/codex-shell-function'
import { getPosixClaudeShellFunction } from '../../../shared/shell/launch/agents/claude-shell-function'
import { BASH_PROMPT_COMMAND_COMPOSITION_BLOCK } from '../../pty/shell-startup/bash-prompt-command-composition'
import {
  BASH_STARTUP_EXEC_GUARD_DISARM_BLOCK,
  getBashStartupExecGuardArmBlock
} from '../../pty/shell-startup/bash-startup-exec-guard'
import {
  BASH_FEATURE_CHANNEL_BLOCK,
  SHELL_STARTUP_IDENTITY_MARKER_BLOCK
} from '../../pty/shell-startup/shell-templates'

export function getDaemonBashShellReadyRcfileContent(): string {
  return `# APIMes Studio daemon bash shell-ready wrapper
${BASH_FEATURE_CHANNEL_BLOCK}
${SHELL_STARTUP_IDENTITY_MARKER_BLOCK}
# Consume the feature channel before profiles so child processes cannot inherit the selection.
__apimes_studio_ready_marker=""
__apimes_studio_want_markers=""
__apimes_studio_has_feature ready && __apimes_studio_ready_marker=1
__apimes_studio_has_feature markers && __apimes_studio_want_markers=1
unset _apimes_studio_shell_features
unset -f __apimes_studio_has_feature
${getBashStartupExecGuardArmBlock({ zshFeatures: 'overlay${__apimes_studio_want_markers:+,markers}' })}
# A system bashrc may already run ble.sh; it never exports this state, so exported copies are inherited.
for __apimes_studio_ble_var in _ble_attached _ble_decode_bind_state; do
  [[ -n "\${!__apimes_studio_ble_var+set}" ]] || continue
  case "$(declare -p "$__apimes_studio_ble_var" 2>/dev/null)" in "declare -x"*) unset "$__apimes_studio_ble_var" ;; esac
done
unset __apimes_studio_ble_var
[[ -f /etc/profile ]] && source /etc/profile
if [[ -f "$HOME/.bash_profile" ]]; then
  source "$HOME/.bash_profile"
elif [[ -f "$HOME/.bash_login" ]]; then
  source "$HOME/.bash_login"
elif [[ -f "$HOME/.profile" ]]; then
  source "$HOME/.profile"
fi
${BASH_STARTUP_EXEC_GUARD_DISARM_BLOCK}
# Force bracketed paste on older readline so multiline startup prompts remain one literal paste.
[[ $- == *i* ]] && bind 'set enable-bracketed-paste on' 2>/dev/null
__apimes_studio_restore_agent_teams_path() {
  [[ -n "\${APIMES_STUDIO_AGENT_TEAMS_SHIM_DIR:-}" ]] || return 0
  case "$PATH" in
    "\${APIMES_STUDIO_AGENT_TEAMS_SHIM_DIR}"|"\${APIMES_STUDIO_AGENT_TEAMS_SHIM_DIR}:"*) return 0 ;;
  esac
  export PATH="\${APIMES_STUDIO_AGENT_TEAMS_SHIM_DIR}:$PATH"
}
__apimes_studio_restore_agent_teams_path
${APIMES_STUDIO_CLI_POSIX_PATH_RESTORE}
# Restore the managed OpenCode config after user profiles may have replaced it.
[[ -n "\${APIMES_STUDIO_OPENCODE_CONFIG_DIR:-}" ]] && export OPENCODE_CONFIG_DIR="\${APIMES_STUDIO_OPENCODE_CONFIG_DIR}"
${MANAGED_DATA_ACCOUNT_POSIX_RESTORE}
[[ -n "\${APIMES_STUDIO_MIMOCODE_CONFIG_DIR:-}" ]] && export MIMOCODE_CONFIG_DIR="\${APIMES_STUDIO_MIMOCODE_CONFIG_DIR}"
${getPosixOmpShellWrapper()}
# Preserve the managed CODEX_HOME after user profiles.
[[ -n "\${APIMES_STUDIO_CODEX_HOME:-}" ]] && export CODEX_HOME="\${APIMES_STUDIO_CODEX_HOME}"
${getPosixCodexShellLaunchPreflight() + getPosixClaudeShellFunction()}
if [[ -n "$__apimes_studio_want_markers" || -n "$__apimes_studio_ready_marker" ]]; then
${BASH_CWD_REPORT_BLOCK}
# OSC 133 C/D clears stale agent status when a CLI exits without a stop hook.
__apimes_studio_initializing_wrapper=1
__apimes_studio_osc133_precmd() {
  local exit_code=$?
  __apimes_studio_in_prompt_command=1
  if [[ -n "\${__apimes_studio_restore_ready_ps1:-}" ]]; then
    PS1="\${PS1%'\\[\\e]777;apimes-studio-shell-ready\\a\\]'}"
    unset __apimes_studio_restore_ready_ps1
  fi
  __apimes_studio_osc133_cwd_report
  __apimes_studio_osc133_command_end "$exit_code"
  printf "\\033]133;A\\007"
  return "$exit_code"
}
__apimes_studio_osc133_command_end() {
  if [[ -n "\${__apimes_studio_in_command:-}" ]]; then
    printf "\\033]133;D;%s\\007" "$1"
    unset __apimes_studio_in_command
  fi
}
__apimes_studio_osc133_preexec() {
  if [[ -n "\${__apimes_studio_prompt_status_capture_command:-}" && "$BASH_COMMAND" == "$__apimes_studio_prompt_status_capture_command" ]]; then
    unset __apimes_studio_initial_prompt
    __apimes_studio_in_legacy_prompt_wrapper=1
    return 0
  fi
  if [[ -n "\${__apimes_studio_initializing_wrapper:-}\${__apimes_studio_in_debug_capture:-}\${__apimes_studio_initial_prompt:-}\${__apimes_studio_in_prompt_dispatch:-}\${__apimes_studio_in_legacy_prompt_wrapper:-}\${__apimes_studio_in_prompt_command:-}" ]]; then
    [[ -z "\${__apimes_studio_initializing_wrapper:-}\${__apimes_studio_in_debug_capture:-}" ]] || return 0
    if [[ -n "\${__apimes_studio_initial_prompt:-}" && "$BASH_COMMAND" == "__apimes_studio_osc133_precmd" ]]; then
      unset __apimes_studio_initial_prompt; return 0
    fi
    if [[ -n "\${__apimes_studio_in_prompt_dispatch:-}" ]]; then
      [[ -n "\${__apimes_studio_dispatching_user_prompt_command:-}" ]] || return 0
      if [[ "\${FUNCNAME[1]:-}" == "__apimes_studio_run_prompt_command_array" ]]; then
        case "$BASH_COMMAND" in
          '(( __apimes_studio_exit_code == 0 ))'|'__apimes_studio_restore_prompt_status "$__apimes_studio_exit_code"'|'eval "$__apimes_studio_prompt_part"'|'eval "$__apimes_studio_final_prompt_command"'|__apimes_studio_dispatching_user_prompt_command=*|__apimes_studio_osc133_precmd|__apimes_studio_osc133_epilogue) return 0 ;;
        esac
      fi
    elif [[ "\${FUNCNAME[1]:-}" == "__apimes_studio_run_prompt_command_array" || "$BASH_COMMAND" == "__apimes_studio_run_prompt_command_array" ]]; then
      return 0
    fi
    [[ -z "\${__apimes_studio_in_legacy_prompt_wrapper:-}" || -n "\${__apimes_studio_dispatching_user_prompt_command:-}" ]] || return 0
    if [[ -n "\${__apimes_studio_in_prompt_command:-}" && "$BASH_COMMAND" == "__apimes_studio_in_debug_capture=1" ]]; then
      return 0
    fi
  fi
  case "\${FUNCNAME[1]:-}" in
    __apimes_studio_osc133_*|__apimes_studio_restore_prompt_status|__bp_*) return 0 ;;
  esac
  case "$BASH_COMMAND" in
    __apimes_studio_osc133_precmd|__apimes_studio_osc133_epilogue) return 0 ;;
    # The prefix is only special while bash-preexec prompt hooks run.
    __bp_*) [[ -n "\${__apimes_studio_in_prompt_command:-}" ]] && return 0 ;;
  esac
  __apimes_studio_run_user_debug_trap
  # Chain the framework trap captured before each prompt's lifecycle re-arm.
  if [[ -n "\${__apimes_studio_chained_debug_trap:-}" ]]; then
    eval "$__apimes_studio_chained_debug_trap" || true
  fi
  [[ -z "\${__apimes_studio_in_prompt_command:-}" ]] || return 0
  # Emit C once per foreground command, excluding prompt hooks and repeated chained-trap calls.
  [[ -z "\${__apimes_studio_in_command:-}" ]] || return 0
  # functrace subshells (e.g. PS0 $(...)) inherit this trap but cannot set __apimes_studio_in_command here.
  (( BASH_SUBSHELL == 0 )) || return 0
  __apimes_studio_osc133_command_start
}
__apimes_studio_osc133_command_start() {
  printf "\\033]133;C\\007"
  __apimes_studio_in_command=1
}
# Adopt the latest user trap before reclaiming lifecycle ownership.
__apimes_studio_osc133_epilogue() {
  # functrace runs DEBUG inside the adoption helpers; keep the prompt flag set so they cannot emit C.
  __apimes_studio_adopt_outer_debug_trap
  unset __apimes_studio_in_prompt_command
  trap '__apimes_studio_osc133_preexec "$_"' DEBUG
  __apimes_studio_osc133_ready
}
__apimes_studio_osc133_ready() {
  # Readline renders PS1 after entering raw mode; prompt hooks still run in cooked mode.
  if [[ -n "$__apimes_studio_ready_marker" ]]; then
    # Attached ble.sh (0.3+) discards Bash's own prompt output and owns the TTY, so print directly.
    if [[ -n "\${_ble_attached-}" ]]; then
      # Its first render runs this before the key decoder attaches; wait for a later prompt.
      if [[ "\${_ble_decode_bind_state:-none}" != none ]]; then
        printf "\\033]777;apimes-studio-shell-ready\\007"
        __apimes_studio_ready_marker=""
      fi
    else
      PS1="\${PS1-}"'\\[\\e]777;apimes-studio-shell-ready\\a\\]'
      __apimes_studio_restore_ready_ps1=1
      __apimes_studio_ready_marker=""
    fi
  fi
}
unset __apimes_studio_want_markers
# Manual ble-attach saved PROMPT_COMMAND and drew the first prompt before this wrapper ran.
# Finish at POSTEXEC, before ble.sh re-enables prompt input modes that would trigger recovery.
if [[ -n "\${_ble_attached-}" ]] && declare -F blehook >/dev/null &&
  blehook PREEXEC+=__apimes_studio_osc133_command_start POSTEXEC+='__apimes_studio_osc133_command_end "$?"' PRECMD+=__apimes_studio_osc133_precmd; then
  __apimes_studio_osc133_precmd
  __apimes_studio_osc133_ready
else
${BASH_PROMPT_COMMAND_COMPOSITION_BLOCK}
__apimes_studio_prepend_prompt_command "__apimes_studio_osc133_precmd"
__apimes_studio_append_prompt_command '__apimes_studio_in_debug_capture=1; __apimes_studio_prompt_had_functrace=""; if [[ -o functrace ]]; then __apimes_studio_prompt_had_functrace=1; set +T; fi; __apimes_studio_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__apimes_studio_prompt_had_functrace" ]] || set -T; unset __apimes_studio_prompt_had_functrace __apimes_studio_in_debug_capture'
__apimes_studio_append_prompt_command "__apimes_studio_osc133_epilogue"
__apimes_studio_had_functrace=""
[[ -o functrace ]] && __apimes_studio_had_functrace=1
set +T
__apimes_studio_debug_trap_spec="$(trap -p DEBUG)"
[[ -z "$__apimes_studio_had_functrace" ]] || set -T
if [[ -n "$__apimes_studio_debug_trap_spec" && "$__apimes_studio_debug_trap_spec" != "trap -- '__apimes_studio_osc133_preexec"* ]]; then
  __apimes_studio_debug_trap_command="\${__apimes_studio_debug_trap_spec#trap -- }"
  __apimes_studio_debug_trap_command="\${__apimes_studio_debug_trap_command% DEBUG}"
  eval "__apimes_studio_user_debug_trap=$__apimes_studio_debug_trap_command"
fi
unset __apimes_studio_debug_trap_spec __apimes_studio_debug_trap_command __apimes_studio_had_functrace
unset -f __apimes_studio_normalize_prompt_command_part __apimes_studio_normalize_prompt_command __apimes_studio_prepend_prompt_command __apimes_studio_append_prompt_command
unset __apimes_studio_prompt_command_normalized
# Arm DEBUG after setup so rcfile commands cannot emit a fake lifecycle before the first prompt.
__apimes_studio_initial_prompt=1
trap '__apimes_studio_osc133_preexec "$_"' DEBUG
fi
unset __apimes_studio_initializing_wrapper
else
unset __apimes_studio_want_markers
fi
`
}
