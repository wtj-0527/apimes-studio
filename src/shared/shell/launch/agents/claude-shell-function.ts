import {
  APIMES_STUDIO_IMAGE_PROTOCOL_ENV,
  APIMES_STUDIO_IMAGE_PROTOCOL_VALUE
} from '../../../terminal/images/terminal-image-protocol'
import {
  CLAUDE_HOOK_PLUGIN_DIR_ENV,
  CLAUDE_MANAGED_HOOK_COMMAND_PATTERN
} from '../../../agent-hook-listener/providers/claude/claude-hook-plugin'

/**
 * Re-read account selection on every launch in Orca-routed panes with a real claude binary.
 * Missing/empty pointer restores the user's config; another pane override wins.
 * Create account homes without a login silently and unset CLAUDE_CODE_OAUTH_TOKEN on managed
 * profiles (via `env -u`, which clears readonly exports too) while preserving non-OAuth Anthropic
 * auth. Refuse nonabsolute pointers rather than run under the wrong account.
 *
 * Shell invariants kept out of the emitted script to preserve worker bundle budget:
 * - `typeset -f`: a user's own claude function wins; `command -v` prints bare names (`-x` checks cwd).
 * - Hook plugin: only attach when the config folder (by default `.claude` in the home Claude reads) has no Orca hooks yet; Windows paths split on `;`.
 * - WSL pointers start with `~/`, resolved against guest `$HOME`.
 * - `exec` + `unset -f`: keeps Claude leading the foreground group in bash (where `exec` only runs external binaries, not `command`) and avoids zsh function recursion or hijacking (`claude` or a user `env` such as grc).
 * - MSYS/Cygwin: exec Claude directly since exec of MSYS `env` orphans it from the pane tree; `command` (zsh: `posix_builtins`) turns a readonly error into the `env` fallback.
 * - `mkdir -p -m 700`: matches Orca's private credentials folder mode.
 */
export function getPosixClaudeShellFunction(): string {
  return `__apimes_studio_claude_binary="$(unalias claude 2>/dev/null || :; command -v claude 2>/dev/null || :)"
if ! typeset -f claude >/dev/null 2>&1 && [[ -n "\${__apimes_studio_claude_binary:-}" && -x "\${__apimes_studio_claude_binary}" ]] &&
   [[ -n "\${APIMES_STUDIO_CLAUDE_PROFILE_POINTER:-}" || -n "\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" || "\${${APIMES_STUDIO_IMAGE_PROTOCOL_ENV}:-}" == '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}' ]]; then
  function __apimes_studio_claude_hook_plugin {
    local __apimes_studio_plugin="\${${CLAUDE_HOOK_PLUGIN_DIR_ENV}:-}" __apimes_studio_sep=':' __apimes_studio_config="\${HOME:-}"
    __apimes_studio_claude_plugins=
    case "$__apimes_studio_plugin" in [A-Za-z]:*) __apimes_studio_sep=';' __apimes_studio_config="\${USERPROFILE:-$__apimes_studio_config}" ;; esac
    __apimes_studio_config="\${1:-$__apimes_studio_config/.claude}"
    [ "$__apimes_studio_config" != "\${APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR:-}" ] && [ -n "$__apimes_studio_plugin" ] || return 0
    case "$__apimes_studio_sep\${CLAUDE_CODE_PLUGIN_DIRS:-}$__apimes_studio_sep" in *"$__apimes_studio_sep$__apimes_studio_plugin$__apimes_studio_sep"*) return 0 ;; esac
    [ -f "$__apimes_studio_plugin/hooks/hooks.json" ] || return 0
    ! grep -qsE '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' "$__apimes_studio_config/settings.json" || return 0
    __apimes_studio_claude_plugins="\${CLAUDE_CODE_PLUGIN_DIRS:+$CLAUDE_CODE_PLUGIN_DIRS$__apimes_studio_sep}$__apimes_studio_plugin"
  }
  function claude {
    local __apimes_studio_claude_home __apimes_studio_claude_pointer="\${APIMES_STUDIO_CLAUDE_PROFILE_POINTER:-}" __apimes_studio_claude_plugins
    if [[ "\${${APIMES_STUDIO_IMAGE_PROTOCOL_ENV}:-}" == '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}' && -z "\${CLAUDE_CODE_FORCE_TERMINAL_IMAGES+x}" ]]; then
      local -x CLAUDE_CODE_FORCE_TERMINAL_IMAGES=1
    fi
    if [ -z "$__apimes_studio_claude_pointer" ]; then
      __apimes_studio_claude_hook_plugin "\${CLAUDE_CONFIG_DIR:-}"
      if [ -n "$__apimes_studio_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__apimes_studio_claude_plugins"; fi
      command claude "$@"; return
    fi
    case "$__apimes_studio_claude_pointer" in '~/'*) __apimes_studio_claude_pointer="\${HOME:-}/\${__apimes_studio_claude_pointer#??}" ;; esac
    __apimes_studio_claude_home="$(cat "$__apimes_studio_claude_pointer" 2>/dev/null || :)"
    if [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ "$CLAUDE_CONFIG_DIR" != "\${APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR:-}" ] &&
      { [ -z "\${APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR:-}" ] || [ "\${CLAUDE_CONFIG_DIR%/}" != "\${APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR%/}" ]; }; then
      __apimes_studio_claude_hook_plugin "$CLAUDE_CONFIG_DIR"
      if [ -n "$__apimes_studio_claude_plugins" ]; then local -x CLAUDE_CODE_PLUGIN_DIRS="$__apimes_studio_claude_plugins"; fi
      command claude "$@"; return
    fi
    if [ -z "$__apimes_studio_claude_home" ] && [ -n "\${CLAUDE_CONFIG_DIR:-}" ] && [ -n "\${APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR:-}" ]; then
      __apimes_studio_claude_hook_plugin "$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR"
      ( unset APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR; export CLAUDE_CONFIG_DIR="$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR"
        [ -z "$__apimes_studio_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__apimes_studio_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    if [ -z "$__apimes_studio_claude_home" ]; then
      __apimes_studio_claude_hook_plugin ''
      ( unset CLAUDE_CONFIG_DIR APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR
        [ -z "$__apimes_studio_claude_plugins" ] || export CLAUDE_CODE_PLUGIN_DIRS="$__apimes_studio_claude_plugins"; unset -f claude; exec claude "$@" ); return
    fi
    case "$__apimes_studio_claude_home" in /*|[A-Za-z]:*) ;; *) return 1 ;; esac
    [ -d "$__apimes_studio_claude_home" ] || mkdir -p -m 700 -- "$__apimes_studio_claude_home" 2>/dev/null
    ( case "\${OSTYPE:-}" in msys*|cygwin*) [ -z "\${ZSH_VERSION:-}" ] || setopt posix_builtins
        command unset CLAUDE_CODE_OAUTH_TOKEN 2>/dev/null &&
          command export CLAUDE_CONFIG_DIR="$__apimes_studio_claude_home" APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR="$__apimes_studio_claude_home" 2>/dev/null &&
          { unset -f claude; exec claude "$@"; } ;; esac
      unset -f env 2>/dev/null || :; exec env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$__apimes_studio_claude_home" APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR="$__apimes_studio_claude_home" claude "$@" )
  }
fi
unset __apimes_studio_claude_binary
`
}

/**
 * Leading newline separates the preceding codex fragment, which has no trailing newline.
 * Uses `command env` because a user `env` function (e.g. grc's) pipes stdout and puts Claude in --print mode.
 */
export function getFishClaudeShellFunction(): string {
  return `
set -l __apimes_studio_claude_type (type -t claude 2>/dev/null)
if test "$__apimes_studio_claude_type" = file; and begin; test -n "$APIMES_STUDIO_CLAUDE_PROFILE_POINTER"; or test -n "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"; or test "$${APIMES_STUDIO_IMAGE_PROTOCOL_ENV}" = '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}'; end
  function __apimes_studio_claude_hook_plugin
    set -l plugin "$${CLAUDE_HOOK_PLUGIN_DIR_ENV}"
    set -l sep ':'
    set -l config "$HOME/.claude"
    if string match -qr '^[A-Za-z]:' -- "$plugin"
      set sep ';'
      test -n "$USERPROFILE"; and set config "$USERPROFILE/.claude"
    end
    test -n "$argv[1]"; and set config "$argv[1]"
    test "$config" != "$APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR"; and test -n "$plugin"; or return 0
    contains -- "$plugin" (string split -- $sep "$CLAUDE_CODE_PLUGIN_DIRS"); and return 0
    test -f "$plugin/hooks/hooks.json"; or return 0
    test -f "$config/settings.json"; and string match -qr -- '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' < "$config/settings.json"; and return 0
    if test -n "$CLAUDE_CODE_PLUGIN_DIRS"; echo "$CLAUDE_CODE_PLUGIN_DIRS$sep$plugin"; else; echo "$plugin"; end
  end
  function claude
    test "$${APIMES_STUDIO_IMAGE_PROTOCOL_ENV}" = '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}'; and not set -q CLAUDE_CODE_FORCE_TERMINAL_IMAGES; and set -lx CLAUDE_CODE_FORCE_TERMINAL_IMAGES 1
    if test -z "$APIMES_STUDIO_CLAUDE_PROFILE_POINTER"
      set -l plugins (__apimes_studio_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    set -l pointer (string replace -r '^~/' "$HOME/" -- "$APIMES_STUDIO_CLAUDE_PROFILE_POINTER")
    set -l profile (cat "$pointer" 2>/dev/null)
    set -l own (string trim -r -c / -- "$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR")
    set -l current (string trim -r -c / -- "$CLAUDE_CONFIG_DIR")
    if test -n "$CLAUDE_CONFIG_DIR"; and test "$CLAUDE_CONFIG_DIR" != "$APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR"; and begin; test -z "$own"; or test "$current" != "$own"; end
      set -l plugins (__apimes_studio_claude_hook_plugin "$CLAUDE_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command claude $argv
      return $status
    end
    if test -z "$profile"; and test -n "$CLAUDE_CONFIG_DIR"; and test -n "$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR"
      set -l plugins (__apimes_studio_claude_hook_plugin "$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR")
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR CLAUDE_CONFIG_DIR="$APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR" claude $argv
      return $status
    end
    if test -z "$profile"
      set -l plugins (__apimes_studio_claude_hook_plugin '')
      test -n "$plugins"; and set -lx CLAUDE_CODE_PLUGIN_DIRS "$plugins"
      command env -u CLAUDE_CONFIG_DIR -u APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR claude $argv
      return $status
    end
    if not string match -qr '^(/|[A-Za-z]:)' -- "$profile"
      return 1
    end
    test -d "$profile"; or mkdir -p -m 700 -- "$profile" 2>/dev/null
    command env -u CLAUDE_CODE_OAUTH_TOKEN CLAUDE_CONFIG_DIR="$profile" APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR="$profile" claude $argv
  end
end
set -e __apimes_studio_claude_type
`
}

/**
 * PowerShell wrapper: normalizes Windows path separators when comparing user config dir,
 * preserves pane-local overrides, attaches Orca's hook plugin when absent, and restores env via
 * `Remove-Item` (on .NET 9+, setting `$null` writes `""` instead of deleting the env var).
 * Skips npm's `claude.ps1` (blocked by Restricted/AllSigned execution policy) and `claude.cmd`
 * on multi-line prompts (which cmd.exe cuts at the first newline) for the target they wrap.
 */
export function getPowerShellClaudeShellFunction(): string {
  return `if (($env:APIMES_STUDIO_CLAUDE_PROFILE_POINTER -or $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV} -or $env:${APIMES_STUDIO_IMAGE_PROTOCOL_ENV} -ceq '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}') -and
    (Get-Command claude -ea 0 | Select-Object -First 1 | Where-Object CommandType -in Application, ExternalScript)) {
function Global:claude {
    $ns = @('CLAUDE_CONFIG_DIR', 'APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR', 'CLAUDE_CODE_FORCE_TERMINAL_IMAGES', 'CLAUDE_CODE_PLUGIN_DIRS', 'CLAUDE_CODE_OAUTH_TOKEN')
    $sv = @{}
    foreach ($n in $ns) { $sv[$n] = [Environment]::GetEnvironmentVariable($n) }
    try {
        if ($env:${APIMES_STUDIO_IMAGE_PROTOCOL_ENV} -ceq '${APIMES_STUDIO_IMAGE_PROTOCOL_VALUE}' -and !(Test-Path Env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES)) {
            $env:CLAUDE_CODE_FORCE_TERMINAL_IMAGES = '1'
        }
        $pt = $env:APIMES_STUDIO_CLAUDE_PROFILE_POINTER
        $ac = ''
        if ([IO.File]::Exists($pt)) {
            $ac = [IO.File]::ReadAllText($pt).TrimEnd()
        }
        $u = $env:APIMES_STUDIO_CLAUDE_USER_CONFIG_DIR
        $ow = ("$u" -replace '/', '\\').TrimEnd('\\')
        if (!$pt -or (
            $env:CLAUDE_CONFIG_DIR -and $env:CLAUDE_CONFIG_DIR -ne $env:APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR -and
            (!$ow -or ("$env:CLAUDE_CONFIG_DIR" -replace '/', '\\').TrimEnd('\\') -ne $ow))) {
        } elseif (!$ac) {
            Remove-Item Env:APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR -ea 0
            if ($env:CLAUDE_CONFIG_DIR -and $u) { $env:CLAUDE_CONFIG_DIR = $u }
            else { Remove-Item Env:CLAUDE_CONFIG_DIR -ea 0 }
        } elseif (![IO.Path]::IsPathRooted($ac)) {
            $global:__ox = $global:LASTEXITCODE = 1
            return
        } else {
            if (![IO.Directory]::Exists($ac)) { $null = New-Item -ItemType Directory -Path $ac -Force -ea 0 }
            Remove-Item Env:CLAUDE_CODE_OAUTH_TOKEN -ea 0
            $env:CLAUDE_CONFIG_DIR = $ac
            $env:APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR = $ac
        }
        $pl = $env:${CLAUDE_HOOK_PLUGIN_DIR_ENV}
        $cf = ($env:CLAUDE_CONFIG_DIR, "$(($env:USERPROFILE, $HOME -match '.')[0])/.claude" -match '.')[0]
        $sp = [IO.Path]::PathSeparator
        $ps = @("$env:CLAUDE_CODE_PLUGIN_DIRS".Split($sp) -match '.')
        if ($pl -and $cf -ne $env:APIMES_STUDIO_CLAUDE_INJECTED_CONFIG_DIR -and $ps -notcontains $pl -and
            [IO.File]::Exists("$pl/hooks/hooks.json") -and
            !(Select-String -Quiet '${CLAUDE_MANAGED_HOOK_COMMAND_PATTERN}' -LiteralPath "$cf/settings.json" -ea 0)) {
            $env:CLAUDE_CODE_PLUGIN_DIRS = ($ps + $pl) -join $sp
        }
        $e = (Get-Command claude -Type Application,ExternalScript -ea Stop | Select-Object -First 1).Source
        $f = @()
        $p1 = $e -like '*.ps1'
        if ($p1 -or ($e -match '\\.(bat|cmd)$' -and $args -match '[\\r\\n]')) {
            $d = [IO.Path]::GetDirectoryName($e)
            $k = "$d/node_modules/@anthropic-ai/claude-code"
            if ([IO.File]::Exists("$k/bin/claude.exe")) { $e = "$k/bin/claude.exe" }
            elseif ([IO.File]::Exists("$k/cli.js")) {
                $e = if ([IO.File]::Exists("$d/node.exe")) { "$d/node.exe" } else { 'node.exe' }
                $f = @("$k/cli.js")
            } elseif (!$p1) {
                $e = "$d/claude.ps1"
                if (![IO.File]::Exists($e)) { throw "The claude batch file in $d cuts multi-line prompts" }
            }
        }
        $v = @(__OrcaEscapeNativeArgs $e $args)
        $global:LASTEXITCODE = 1
        if ($MyInvocation.ExpectingInput) { $input | & $e @f @v } else { & $e @f @v }
        $global:__ox = $global:LASTEXITCODE = $LASTEXITCODE
    } catch { $global:__ox = $global:LASTEXITCODE = 1; Write-Error $_ -ea Continue }
    finally {
        foreach ($n in $ns) {
            if ($null -eq $sv[$n]) { Remove-Item -LiteralPath "Env:$n" -ea 0 }
            else { [Environment]::SetEnvironmentVariable($n, $sv[$n]) }
        }
    }
}
}
`
}
