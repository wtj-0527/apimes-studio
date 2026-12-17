// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__orca_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__orca_cwd_reported-}" ]]; then
    __orca_cwd_reported=$PWD
    local LC_ALL=C __apimes_e= __apimes_c __apimes_i
    for (( __apimes_i = 0; __apimes_i < \${#PWD}; __apimes_i++ )); do
      __apimes_c=\${PWD:__apimes_i:1}
      case $__apimes_c in
        [A-Za-z0-9/._~-]) __apimes_e+=$__apimes_c ;;
        *) builtin printf -v __apimes_c '%d' "'$__apimes_c"; builtin printf -v __apimes_c '%%%02X' $(( __apimes_c & 255 )); __apimes_e+=$__apimes_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__apimes_e" != //* ]]; then
      __apimes_e="/\${__apimes_e:1:1}:/\${__apimes_e:3}"
    fi
    __orca_cwd_encoded=$__apimes_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__orca_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__orca_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__orca_cwd_reported-} ]]; then
    builtin typeset -g __orca_cwd_reported=$PWD
    local __apimes_e= __apimes_c __apimes_i
    for (( __apimes_i = 1; __apimes_i <= $#PWD; __apimes_i++ )); do
      __apimes_c=$PWD[__apimes_i]
      case $__apimes_c in
        ([A-Za-z0-9/._~-]) __apimes_e+=$__apimes_c ;;
        (*) builtin printf -v __apimes_c '%d' "'$__apimes_c"; builtin printf -v __apimes_c '%%%02X' $(( __apimes_c & 255 )); __apimes_e+=$__apimes_c ;;
      esac
    done
    builtin typeset -g __orca_cwd_encoded=$__apimes_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__orca_cwd_encoded-}"
}`
