import { basename, win32 as pathWin32 } from 'node:path'

export const POSIX_SHELL_STARTUP_COMMAND_ENV = 'APIMES_STUDIO_POSIX_SHELL_STARTUP_COMMAND'

export function supportsPosixShellStartupCommand(shellPath: string): boolean {
  const shellName = pathWin32.basename(basename(shellPath)).toLowerCase()
  return shellName === 'bash' || shellName === 'zsh' || shellName === 'fish'
}

export function getBashStartupCommandPromptBlock(): string {
  return `if [[ \${${POSIX_SHELL_STARTUP_COMMAND_ENV}+present} == present ]]; then
  __apimes_studio_remove_startup_command_prompt_hook() {
    local __apimes_studio_item
    local -a __apimes_studio_remaining=()
    if (( BASH_VERSINFO[0] > 5 || (BASH_VERSINFO[0] == 5 && BASH_VERSINFO[1] >= 1) )); then
      for __apimes_studio_item in "\${PROMPT_COMMAND[@]+"\${PROMPT_COMMAND[@]}"}"; do
        [[ "$__apimes_studio_item" == "__apimes_studio_run_startup_command" ]] || __apimes_studio_remaining+=("$__apimes_studio_item")
      done
      PROMPT_COMMAND=("\${__apimes_studio_remaining[@]+"\${__apimes_studio_remaining[@]}"}")
    else
      for __apimes_studio_item in "\${__apimes_studio_prompt_command_suffix[@]+"\${__apimes_studio_prompt_command_suffix[@]}"}"; do
        [[ "$__apimes_studio_item" == "__apimes_studio_run_startup_command" ]] || __apimes_studio_remaining+=("$__apimes_studio_item")
      done
      __apimes_studio_prompt_command_suffix=("\${__apimes_studio_remaining[@]+"\${__apimes_studio_remaining[@]}"}")
    fi
  }
  __apimes_studio_run_startup_command() {
    __apimes_studio_in_startup_command=1
    local __apimes_studio_command="$${POSIX_SHELL_STARTUP_COMMAND_ENV}" __apimes_studio_status
    unset ${POSIX_SHELL_STARTUP_COMMAND_ENV}
    __apimes_studio_remove_startup_command_prompt_hook
    unset -f __apimes_studio_remove_startup_command_prompt_hook
    builtin history -s "$__apimes_studio_command" 2>/dev/null || true
    builtin printf '%s\n' "$__apimes_studio_command"
    __apimes_studio_in_command=1
    builtin printf "\\033]133;C\\007"
    eval "$__apimes_studio_command"
    __apimes_studio_status=$?
    builtin printf "\\033]133;D;%s\\007" "$__apimes_studio_status"
    unset -f __apimes_studio_run_startup_command
    # Why last: functrace runs DEBUG before every statement here, and only the flag keeps it from emitting C.
    unset __apimes_studio_in_command __apimes_studio_in_startup_command
  }
  __apimes_studio_append_prompt_command "__apimes_studio_run_startup_command"
fi`
}
