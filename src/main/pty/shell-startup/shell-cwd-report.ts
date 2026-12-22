// Encode only on folder changes; re-send each prompt so a child shell's report cannot stick.
export const BASH_CWD_REPORT_BLOCK = `__apimes_studio_osc133_cwd_report() {
  if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" ]]; then
    # Virtual MSYS mounts need a native path probe; never publish them as Windows root folders.
    case "$PWD" in /[A-Za-z]|/[A-Za-z]/*|//*) ;; *) return 0 ;; esac
  fi
  if [[ "$PWD" != "\${__apimes_studio_cwd_reported-}" ]]; then
    __apimes_studio_cwd_reported=$PWD
    local LC_ALL=C __apimes_studio_e= __apimes_studio_c __apimes_studio_i
    for (( __apimes_studio_i = 0; __apimes_studio_i < \${#PWD}; __apimes_studio_i++ )); do
      __apimes_studio_c=\${PWD:__apimes_studio_i:1}
      case $__apimes_studio_c in
        [A-Za-z0-9/._~-]) __apimes_studio_e+=$__apimes_studio_c ;;
        *) builtin printf -v __apimes_studio_c '%d' "'$__apimes_studio_c"; builtin printf -v __apimes_studio_c '%%%02X' $(( __apimes_studio_c & 255 )); __apimes_studio_e+=$__apimes_studio_c ;;
      esac
    done
    if [[ -n "\${MSYSTEM:-}" && -z "\${WSL_DISTRO_NAME:-}" && "$__apimes_studio_e" != //* ]]; then
      __apimes_studio_e="/\${__apimes_studio_e:1:1}:/\${__apimes_studio_e:3}"
    fi
    __apimes_studio_cwd_encoded=$__apimes_studio_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__apimes_studio_cwd_encoded-}"
}`

export const ZSH_CWD_REPORT_BLOCK = `__apimes_studio_cwd_report() {
  builtin emulate -L zsh
  builtin setopt no_multibyte
  if [[ $PWD != \${__apimes_studio_cwd_reported-} ]]; then
    builtin typeset -g __apimes_studio_cwd_reported=$PWD
    local __apimes_studio_e= __apimes_studio_c __apimes_studio_i
    for (( __apimes_studio_i = 1; __apimes_studio_i <= $#PWD; __apimes_studio_i++ )); do
      __apimes_studio_c=$PWD[__apimes_studio_i]
      case $__apimes_studio_c in
        ([A-Za-z0-9/._~-]) __apimes_studio_e+=$__apimes_studio_c ;;
        (*) builtin printf -v __apimes_studio_c '%d' "'$__apimes_studio_c"; builtin printf -v __apimes_studio_c '%%%02X' $(( __apimes_studio_c & 255 )); __apimes_studio_e+=$__apimes_studio_c ;;
      esac
    done
    builtin typeset -g __apimes_studio_cwd_encoded=$__apimes_studio_e
  fi
  builtin printf '\\033]7;file://localhost%s\\007' "\${__apimes_studio_cwd_encoded-}"
}`
