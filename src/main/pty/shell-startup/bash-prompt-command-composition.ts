export const BASH_PROMPT_COMMAND_COMPOSITION_BLOCK = `# Finish bash-preexec's deferred install now; composing PROMPT_COMMAND would strand its install string.
# Not under function tracing: there APIMes Studio's chained DEBUG trap fires preexec during prompt hooks, pairing the wrong command.
# Not for a multi-element PROMPT_COMMAND before bash 5.1: the install rewrites only element 0, so preexec reports the later elements.
if [[ -n "\${__bp_install_string:-}" && -z "\${__bp_enable_subshells:-}" && ! -o functrace && "\${PROMPT_COMMAND[*]:-}" == *"$__bp_install_string"* ]] &&
  ! shopt -q extdebug &&
  { [[ "\${!PROMPT_COMMAND[*]}" == 0 ]] || (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); }; then
  # Its recursion guards skip the install's precmd run (the first prompt runs it) and keep this rcfile out of preexec.
  __bp_inside_precmd=1 __bp_inside_preexec=1
  eval "$__bp_install_string"
  __bp_preexec_interactive_mode=""
  __bp_inside_precmd=0 __bp_inside_preexec=0
fi
__apimes_normalize_prompt_command_part() {
  local __apimes_value="$1" __apimes_output_name="$2" __apimes_character __apimes_chunk
  local __apimes_value_length=\${#1} __apimes_suffix_length=0 __apimes_backslash_length=0
  local __apimes_output_length __apimes_scan_start
  while (( __apimes_value_length - __apimes_suffix_length >= 1024 )); do
    __apimes_scan_start=$(( __apimes_value_length - __apimes_suffix_length - 1024 ))
    __apimes_chunk="\${__apimes_value:__apimes_scan_start:1024}"
    case "$__apimes_chunk" in
      *[!$' \\t\\n;']*) break ;;
      *) __apimes_suffix_length=$(( __apimes_suffix_length + 1024 )) ;;
    esac
  done
  while (( __apimes_suffix_length < __apimes_value_length )); do
    __apimes_character="\${__apimes_value: -__apimes_suffix_length - 1:1}"
    case "$__apimes_character" in
      ' '|$'\\t'|$'\\n'|';') __apimes_suffix_length=$(( __apimes_suffix_length + 1 )) ;;
      *) break ;;
    esac
  done
  __apimes_output_length=$(( \${#__apimes_value} - __apimes_suffix_length ))
  while (( __apimes_output_length - __apimes_backslash_length >= 1024 )); do
    __apimes_scan_start=$(( __apimes_output_length - __apimes_backslash_length - 1024 ))
    __apimes_chunk="\${__apimes_value:__apimes_scan_start:1024}"
    case "$__apimes_chunk" in
      *[!\\\\]*) break ;;
      *) __apimes_backslash_length=$(( __apimes_backslash_length + 1024 )) ;;
    esac
  done
  while (( __apimes_backslash_length < __apimes_output_length )); do
    __apimes_character="\${__apimes_value:__apimes_output_length - __apimes_backslash_length - 1:1}"
    [[ "$__apimes_character" == '\\' ]] || break
    __apimes_backslash_length=$(( __apimes_backslash_length + 1 ))
  done
  # Preserve the first separator when an odd backslash run escapes it.
  if (( __apimes_suffix_length > 0 && __apimes_backslash_length % 2 == 1 )); then
    __apimes_suffix_length=$(( __apimes_suffix_length - 1 ))
    __apimes_backslash_length=0
  fi
  __apimes_output_length=$(( \${#__apimes_value} - __apimes_suffix_length ))
  __apimes_value="\${__apimes_value:0:__apimes_output_length}"
  # Bash 4.4-5.0 scalar prompt evaluation preserves an odd terminal backslash.
  if (( __apimes_suffix_length == 0 && ((BASH_VERSINFO[0] == 4 && BASH_VERSINFO[1] >= 4) || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] == 0)) && __apimes_backslash_length % 2 == 1 )); then
    __apimes_value="$__apimes_value\\\\"
  fi
  printf -v "$__apimes_output_name" '%s' "$__apimes_value"
}
__orca_restore_prompt_status() {
  return "$1"
}
__apimes_update_user_debug_trap() {
  local __apimes_debug_trap_spec="$1" __apimes_unchanged_debug_trap_spec="$2"
  local __apimes_debug_trap_command
  [[ "$__apimes_debug_trap_spec" != "$__apimes_unchanged_debug_trap_spec" ]] || return 0
  [[ "$__apimes_debug_trap_spec" != "trap -- '__orca_osc133_preexec' DEBUG" ]] || return 0
  if [[ -z "$__apimes_debug_trap_spec" ]]; then
    __apimes_user_debug_trap=""
    unset __apimes_chained_debug_trap
    return 0
  fi
  __apimes_debug_trap_command="\${__apimes_debug_trap_spec#trap -- }"
  __apimes_debug_trap_command="\${__apimes_debug_trap_command% DEBUG}"
  eval "__apimes_user_debug_trap=$__apimes_debug_trap_command"
  unset __apimes_chained_debug_trap
}
__apimes_run_user_debug_trap() {
  if [[ -n "\${__apimes_user_debug_trap:-}" ]]; then
    eval "$__apimes_user_debug_trap" || true
  fi
}
__apimes_adopt_outer_debug_trap() {
  local __apimes_debug_trap_spec="\${__orca_outer_debug_trap_spec:-}"
  unset __orca_outer_debug_trap_spec
  __apimes_update_user_debug_trap "$__apimes_debug_trap_spec" "trap -- '__orca_osc133_preexec' DEBUG"
}
__apimes_run_prompt_command_array() {
  local __orca_exit_code="\${__orca_prompt_status:-$?}" __apimes_prompt_part __apimes_prompt_index __apimes_user_count
  local __apimes_suffix_part
  local __apimes_final_prompt_command
  local __apimes_in_prompt_dispatch=1 __apimes_dispatching_user_prompt_command=""
  unset __orca_prompt_status
  __apimes_adopt_outer_debug_trap
  trap '__orca_osc133_preexec' DEBUG
  for __apimes_prompt_part in "\${__apimes_prompt_command_prefix[@]+"\${__apimes_prompt_command_prefix[@]}"}"; do
    if (( __orca_exit_code == 0 )); then
      eval "$__apimes_prompt_part"
    else
      __orca_restore_prompt_status "$__orca_exit_code" || eval "$__apimes_prompt_part"
    fi
  done
  __apimes_user_count=0
  for __apimes_prompt_part in "\${__apimes_prompt_command_array[@]+"\${__apimes_prompt_command_array[@]}"}"; do
    __apimes_user_count=$(( __apimes_user_count + 1 ))
  done
  for (( __apimes_prompt_index = 0; __apimes_prompt_index + 1 < __apimes_user_count; __apimes_prompt_index++ )); do
    __apimes_prompt_part="\${__apimes_prompt_command_array[__apimes_prompt_index]}"
    __apimes_dispatching_user_prompt_command=1
    if (( __orca_exit_code == 0 )); then
      eval "$__apimes_prompt_part"
    else
      __orca_restore_prompt_status "$__orca_exit_code" || eval "$__apimes_prompt_part"
    fi
    __apimes_dispatching_user_prompt_command=""
  done
  if (( __apimes_user_count > 0 )); then
    __apimes_prompt_part="\${__apimes_prompt_command_array[__apimes_user_count - 1]}"
    # Why: keep the final user hook and APIMes Studio suffixes in one status-preserving eval.
    __apimes_final_prompt_command='eval "$__apimes_prompt_part"'
    for __apimes_suffix_part in "\${__orca_prompt_command_suffix[@]+"\${__orca_prompt_command_suffix[@]}"}"; do
      __apimes_final_prompt_command+=$'\\n'"$__apimes_suffix_part"
    done
    __apimes_dispatching_user_prompt_command=1
    if (( __orca_exit_code == 0 )); then
      eval "$__apimes_final_prompt_command"
    else
      __orca_restore_prompt_status "$__orca_exit_code" || eval "$__apimes_final_prompt_command"
    fi
    __apimes_dispatching_user_prompt_command=""
  else
    for __apimes_prompt_part in "\${__orca_prompt_command_suffix[@]+"\${__orca_prompt_command_suffix[@]}"}"; do
      if (( __orca_exit_code == 0 )); then
        eval "$__apimes_prompt_part"
      else
        __orca_restore_prompt_status "$__orca_exit_code" || eval "$__apimes_prompt_part"
      fi
    done
  fi
  return "$__orca_exit_code"
}
__apimes_finish_legacy_prompt_dispatch() {
  local __apimes_suffix_part
  if [[ -n "\${__apimes_in_prompt_command:-}" ]]; then
    for __apimes_suffix_part in "\${__orca_prompt_command_suffix[@]+"\${__orca_prompt_command_suffix[@]}"}"; do
      eval "$__apimes_suffix_part"
    done
  fi
}
__apimes_normalize_prompt_command() {
  [[ -z "\${__apimes_prompt_command_normalized:-}" ]] || return 0
  local __apimes_prompt_part
  local -a __apimes_normalized=()
  for __apimes_prompt_part in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
    __apimes_normalize_prompt_command_part "$__apimes_prompt_part" __apimes_prompt_part
    [[ -n "$__apimes_prompt_part" ]] && __apimes_normalized+=("$__apimes_prompt_part")
  done
  __apimes_prompt_command_normalized=1
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("\${__apimes_normalized[@]+"\${__apimes_normalized[@]}"}")
  else
    __apimes_prompt_command_array=("\${__apimes_normalized[@]+"\${__apimes_normalized[@]}"}")
    __apimes_prompt_command_prefix=()
    __orca_prompt_command_suffix=()
    unset PROMPT_COMMAND
    # Why: PID scope distinguishes legacy prompt dispatch from ordinary user command text.
    __apimes_prompt_status_variable="__orca_prompt_status_$$"
    __apimes_prompt_status_capture_command="$__apimes_prompt_status_variable=\\$?"
    __apimes_prompt_status_value="\\\${$__apimes_prompt_status_variable}"
    # Why: a changed DEBUG trap misses the capture command, and bash <= 4.3 reverts traps set in functions.
    PROMPT_COMMAND="$__apimes_prompt_status_capture_command; __apimes_in_legacy_prompt_wrapper=1; __orca_prompt_status=$__apimes_prompt_status_value"'; __orca_prompt_had_functrace=""; if [[ -o functrace ]]; then __orca_prompt_had_functrace=1; set +T; fi; __orca_outer_debug_trap_spec="$(trap -p DEBUG)"; [[ -z "$__orca_prompt_had_functrace" ]] || set -T; unset __orca_prompt_had_functrace; __apimes_run_prompt_command_array; __apimes_finish_legacy_prompt_dispatch; trap __orca_osc133_preexec DEBUG; unset __apimes_in_legacy_prompt_wrapper'
  fi
}
__apimes_prepend_prompt_command() {
  local command="$1"
  __apimes_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND=("$command" "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}")
  else
    __apimes_prompt_command_prefix=("$command" "\${__apimes_prompt_command_prefix[@]+"\${__apimes_prompt_command_prefix[@]}"}")
  fi
}
__orca_append_prompt_command() {
  local command="$1"
  __apimes_normalize_prompt_command
  if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
    PROMPT_COMMAND+=("$command")
  else
    __orca_prompt_command_suffix+=("$command")
  fi
}`
