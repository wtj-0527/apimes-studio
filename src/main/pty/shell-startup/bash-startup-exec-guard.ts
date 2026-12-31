import { SHELL_STARTUP_FEATURE_ENV } from './shell-startup-features'

type BashStartupExecGuardOptions = {
  /** Shell text for the features an exec'd zsh takes over; `ready` is added while the marker is still due. */
  zshFeatures: string
  /** Printed before any exec in a WSL pane that waits for readiness. */
  wslReadyMarkerEscaped?: string
}

/**
 * A DEBUG trap that acts just before a startup file execs another shell and so drops the bash wrapper.
 * Setting these variables any earlier would leak them into tmux or fish, and shadow a sourced
 * ZDOTDIR="${ZDOTDIR:-default}".
 */
export function getBashStartupExecGuardArmBlock({
  zshFeatures,
  wslReadyMarkerEscaped
}: BashStartupExecGuardOptions): string {
  const marksReady =
    wslReadyMarkerEscaped && '-n "${__apimes_studio_ready_marker:-}" && -n "${WSL_DISTRO_NAME:-}"'
  // A WSL pane holds its startup command for the marker, so there an exec inside a function counts too.
  const traceOther = marksReady
    ? `if [[ ${marksReady} ]]; then __apimes_studio_trace_startup; else __apimes_studio_untrace_startup; fi`
    : '__apimes_studio_untrace_startup'
  const markReadyBlock = marksReady
    ? `
      # WSL: the host would hold the startup command until its timeout if the new shell has no wrapper.
      if [[ ${marksReady} ]]; then
        __apimes_studio_ready_marker=""
        printf "${wslReadyMarkerEscaped}"
      fi`
    : ''
  return `# Acts only when a handed-off exec failed and bash went on.
__apimes_studio_undo_zsh_handoff() {
  [[ -n "\${__apimes_studio_zsh_handoff:-}" ]] || return 0
  export ZDOTDIR="$APIMES_STUDIO_ORIG_ZDOTDIR"
  [[ -n "$ZDOTDIR" ]] || unset ZDOTDIR
  [[ -z "$__apimes_studio_bash_histfile" ]] || export APIMES_STUDIO_HISTFILE="$__apimes_studio_bash_histfile"
  unset APIMES_STUDIO_ORIG_ZDOTDIR ${SHELL_STARTUP_FEATURE_ENV} __apimes_studio_zsh_handoff __apimes_studio_bash_histfile
}
# Record the functrace the guard itself turned on, so only that is ever turned off.
__apimes_studio_trace_startup() { __apimes_studio_exec_guard_traced=1; set -T; }
__apimes_studio_untrace_startup() { [[ -z "$__apimes_studio_exec_guard_traced" ]] || set +T; __apimes_studio_exec_guard_traced=""; }
# Always returns 0: under extdebug a nonzero DEBUG return skips the command. The trap's first word is
# the function, because profile tools that chain the previous DEBUG trap often keep only that word.
__apimes_studio_exec_guard() {
  [[ -n "\${__apimes_studio_exec_guard_armed:-}" ]] || return 0
  __apimes_studio_undo_zsh_handoff
  # Trace into sourced files but not into functions: tools such as nvm run thousands of commands there.
  if [[ -z "$__apimes_studio_exec_guard_traced" && -o functrace ]]; then
    # Also catches extdebug, or a set -T inside a function.
    __apimes_studio_exec_guard_functrace=1
  elif [[ -z "$__apimes_studio_exec_guard_functrace" ]]; then
    case "$BASH_COMMAND" in
      # A user trap set here replaces the guard, and must not inherit its functrace.
      trap[[:space:]]*|'builtin trap'*|'command trap'*|exec[[:space:]]*) __apimes_studio_untrace_startup ;;
      .[[:space:]]*|\\\\.[[:space:]]*|source[[:space:]]*|'builtin .'*|'builtin source'*|'command .'*|'command source'*) __apimes_studio_trace_startup ;;
      *) ${traceOther} ;;
    esac
  fi
  # Hot path: runs for every traced command, so filter before any other work.
  case "$BASH_COMMAND" in 'command -'*) return 0 ;; exec[[:space:]]*|set[[:space:]]*|shopt[[:space:]]*|command[[:space:]]*|builtin[[:space:]]*) ;; *) return 0 ;; esac
  (( BASH_SUBSHELL == 0 )) || return 0
  local __apimes_studio_word __apimes_studio_name="" __apimes_studio_flags __apimes_studio_zsh_dir
  local -a __apimes_studio_words
  # Splits on the user's IFS; an exotic one such as IFS=: can hide an exec, which then runs unguarded.
  read -ra __apimes_studio_words <<<"$BASH_COMMAND"
  # command/builtin exec still replaces bash.
  while [[ "\${__apimes_studio_words[0]:-}" == command || "\${__apimes_studio_words[0]:-}" == builtin ]]; do
    __apimes_studio_words=("\${__apimes_studio_words[@]:1}")
  done
  case "\${__apimes_studio_words[0]:-}" in
    exec)
      __apimes_studio_word="\${__apimes_studio_words[1]:-}"
      # Redirection-only execs keep bash: exec 3>f, exec 200>f, exec {fd}>f, exec >log.
      case "$__apimes_studio_word" in ''|'<'*|'>'*|'&'*|'{'*) return 0 ;; esac
      local __apimes_studio_digits="\${__apimes_studio_word%%[!0-9]*}"
      if [[ -n "$__apimes_studio_digits" ]]; then
        case "\${__apimes_studio_word#"$__apimes_studio_digits"}" in '<'*|'>'*) return 0 ;; esac
      fi${markReadyBlock}
      __apimes_studio_words=("\${__apimes_studio_words[@]:1}")
      while [[ "\${__apimes_studio_words[0]:-}" == -* ]]; do
        # exec -a takes a name.
        case "\${__apimes_studio_words[0]}" in
          *a) __apimes_studio_words=("\${__apimes_studio_words[@]:2}") ;;
          *) __apimes_studio_words=("\${__apimes_studio_words[@]:1}") ;;
        esac
      done
      __apimes_studio_word="\${__apimes_studio_words[0]:-}"
      case "$__apimes_studio_word" in '"'*'"'|"'"*"'") __apimes_studio_word="\${__apimes_studio_word:1:\${#__apimes_studio_word}-2}" ;; esac
      case "$__apimes_studio_word" in '$SHELL'|'\${SHELL}') __apimes_studio_word="\${SHELL:-}" ;; esac
      __apimes_studio_zsh_dir="\${BASH_SOURCE[0]%/bash/rcfile}/zsh"
      [[ "\${__apimes_studio_word##*/}" == zsh && -f "$__apimes_studio_zsh_dir/.zshenv" ]] || return 0
      # zsh -f reads no .zshenv, so the wrapper could not take these variables back.
      case "\${__apimes_studio_words[1]:-}" in -f*|-[!-]*f*|--no-rcs) return 0 ;; esac
      # A system zshenv runs before the wrapper; with ZDOTDIR already set it would skip its own default.
      for __apimes_studio_word in /etc/zshenv /etc/zsh/zshenv; do
        [[ -f "$__apimes_studio_word" && -r "$__apimes_studio_word" ]] || continue
        IFS= read -r -d '' __apimes_studio_name <"$__apimes_studio_word"
        [[ "$__apimes_studio_name" == *ZDOTDIR* ]] && return 0
      done
      __apimes_studio_zsh_handoff=1
      export APIMES_STUDIO_ORIG_ZDOTDIR="\${ZDOTDIR:-}" ZDOTDIR="$__apimes_studio_zsh_dir"
      export ${SHELL_STARTUP_FEATURE_ENV}="${zshFeatures}\${__apimes_studio_ready_marker:+,ready}"
      # This names bash's history file; zsh would trim it to its own SAVEHIST.
      __apimes_studio_bash_histfile="\${APIMES_STUDIO_HISTFILE:-}"
      unset APIMES_STUDIO_HISTFILE
      ;;
    set)
      # The user's own functrace must survive cleanup. Only option words before the first operand
      # or -- count, so set -- TERM is ignored while -eT and -o functrace are not.
      for __apimes_studio_word in "\${__apimes_studio_words[@]:1}"; do
        if [[ -n "$__apimes_studio_name" ]]; then
          [[ "$__apimes_studio_word" == functrace ]] && __apimes_studio_exec_guard_functrace=\${__apimes_studio_name#-}
          __apimes_studio_name=""
          continue
        fi
        case "$__apimes_studio_word" in
          --|-) break ;;
          -*|+*) ;;
          *) break ;;
        esac
        case "$__apimes_studio_word" in
          -*T*) __apimes_studio_exec_guard_functrace=1 ;;
          +*T*) __apimes_studio_exec_guard_functrace="" ;;
        esac
        case "$__apimes_studio_word" in
          -*o) __apimes_studio_name=1 ;;
          +*o) __apimes_studio_name=- ;;
        esac
      done
      ;;
    shopt)
      # shopt -so functrace / -uo functrace.
      __apimes_studio_flags=""
      for __apimes_studio_word in "\${__apimes_studio_words[@]:1}"; do
        case "$__apimes_studio_word" in
          -*) __apimes_studio_flags="$__apimes_studio_flags$__apimes_studio_word" ;;
          functrace)
            case "$__apimes_studio_flags" in
              *o*s*|*s*o*) __apimes_studio_exec_guard_functrace=1 ;;
              *o*u*|*u*o*) __apimes_studio_exec_guard_functrace="" ;;
            esac
            ;;
        esac
      done
      ;;
  esac
  return 0
}
# The guard costs a trap call per startup command, so arm it only when a startup file bash reads holds
# an exec it acts on (a builtin read for short files, no fork). An exec in a deeper file, such as
# one ~/.bashrc sources, is missed when none of these files holds one.
__apimes_studio_startup_file_mentions_exec() {
  local __apimes_studio_text=""
  [[ -f "$1" && -r "$1" ]] || return 1
  # The builtin is slow on long files in bash 3.2 and Git Bash, so past 4 KB a fork is cheaper.
  IFS= read -r -d '' -n 4096 __apimes_studio_text <"$1" && { __apimes_studio_text="$(<"$1")"; } 2>/dev/null
  [[ "$__apimes_studio_text" == *exec[[:space:]]* ]] || return 1
${marksReady ? `  [[ ${marksReady} ]] && return 0\n` : ''}  # Same line, not a comment: Git Bash's stock /etc/profile holds an unrelated exec and an unrelated zsh.
  local __apimes_studio_exec_line=$'(^|\\n)[ \\t]*([^# \\t\\n][^\\n]*[ \\t;&|({])?exec[ \\t][^\\n]*(zsh|SHELL)'
  [[ "$__apimes_studio_text" =~ $__apimes_studio_exec_line ]]
}
__apimes_studio_exec_guard_armed=""
# /etc/profile sources /etc/profile.d/*.sh on most distros, and a login file often sources another
# (.bash_profile sourcing .profile), so read all three. An unmatched glob stays literal and is skipped.
for __apimes_studio_login_file in /etc/profile "$HOME/.bash_profile" "$HOME/.bash_login" "$HOME/.profile" \\
  "$HOME/.bashrc" /etc/profile.d/*.sh; do
  __apimes_studio_startup_file_mentions_exec "$__apimes_studio_login_file" && __apimes_studio_exec_guard_armed=1 && break
done
unset __apimes_studio_login_file
unset -f __apimes_studio_startup_file_mentions_exec
if [[ -n "$__apimes_studio_exec_guard_armed" ]]; then
  __apimes_studio_exec_guard_functrace=""
  __apimes_studio_exec_guard_traced=""
  # Commands in sourced startup files reach a DEBUG trap only under functrace.
  if [[ -o functrace ]]; then __apimes_studio_exec_guard_functrace=1; else __apimes_studio_trace_startup; fi
  # Pass $_ through: bash sets $_ to the trap command's last word, so profiles using . "$_" or cd "$_"
  # keep their value.
  trap '__apimes_studio_exec_guard "$_"' DEBUG
fi`
}

export const BASH_STARTUP_EXEC_GUARD_DISARM_BLOCK = `# Drop the exec guard before the user's own DEBUG trap is adopted below; a trap the user set replaced it.
if [[ -n "$__apimes_studio_exec_guard_armed" ]]; then
  # A failed exec drops the trap on bash 3.2, so take back its handoff here.
  __apimes_studio_undo_zsh_handoff
  # Inert from here, or a chained guard would turn functrace back on below.
  __apimes_studio_exec_guard_armed=""
  # The literal is what trap -p prints for the guard.
  [[ "$(trap -p DEBUG)" == 'trap -- '\\''__apimes_studio_exec_guard "$_"'\\'' DEBUG' ]] && trap - DEBUG
  [[ -n "$__apimes_studio_exec_guard_functrace" ]] || __apimes_studio_untrace_startup
fi
# The guard stays defined: a profile tool may have chained the trap, and it is inert once disarmed.
unset __apimes_studio_exec_guard_armed __apimes_studio_exec_guard_functrace __apimes_studio_exec_guard_traced`
