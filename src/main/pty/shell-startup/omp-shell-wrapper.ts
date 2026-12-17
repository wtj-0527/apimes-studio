// Typed OMP needs APIMes Studio's status extension explicitly; preserve PI_CODING_AGENT_DIR as the user's mutable auth/config/session home.

const OMP_SUBCOMMANDS = [
  '__complete',
  'acp',
  'agents',
  'auth-broker',
  'auth-gateway',
  'bench',
  'commit',
  'completions',
  'config',
  'dry-balance',
  'gallery',
  'grep',
  'grievances',
  'install',
  'join',
  'models',
  'plugin',
  'read',
  'say',
  'search',
  'setup',
  'shell',
  'ssh',
  'stats',
  'tiny-models',
  'token',
  'ttsr',
  'update',
  'usage',
  'worktree',
  'q',
  'wt'
] as const

export function getPosixOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join('|')
  return `# Why: OMP does not auto-load APIMes Studio's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
__apimes_omp_should_skip_extension() {
  case "\${1:-}" in
    'help'|'--help'|'-h'|'--version'|'-v') return 0 ;;
    ${subcommands}) return 0 ;;
  esac
  return 1
}
__apimes_omp_cwd_is_usable() {
  local __apimes_physical_cwd
  [[ -x . ]] || return 1
  if [[ -n "\${PWD:-}" && -d "\${PWD:-}" ]]; then
    [[ "\${PWD}" -ef . ]]
  else
    # Why compare the path: shell builtins can print a cached path for a deleted cwd.
    __apimes_physical_cwd="$(builtin pwd -P 2>/dev/null)" || return 1
    [[ -d "$__apimes_physical_cwd" && "$__apimes_physical_cwd" -ef . ]]
  fi
}
__apimes_omp_invoke() {
  local __apimes_use_extension="$1"
  shift
  if [[ $__apimes_use_extension -eq 1 && -n "\${APIMES_STUDIO_OMP_STATUS_EXTENSION:-}" && -f "\${APIMES_STUDIO_OMP_STATUS_EXTENSION}" ]]; then
    if [[ "\${1:-}" == "launch" ]]; then
      shift
      command omp launch --extension "\${APIMES_STUDIO_OMP_STATUS_EXTENSION}" "$@"
    else
      command omp --extension "\${APIMES_STUDIO_OMP_STATUS_EXTENSION}" "$@"
    fi
  else
    command omp "$@"
  fi
}
__apimes_omp() {
  local __apimes_use_extension=1
  __apimes_omp_should_skip_extension "\${1:-}" && __apimes_use_extension=0
  if ! __apimes_omp_cwd_is_usable; then
    local __apimes_logical_cwd="\${PWD:-\${APIMES_STUDIO_WORKTREE_PATH:-\${APIMES_STUDIO_ROOT_PATH:-}}}"
    # Why: a restored shell can retain the deleted directory inode after its path is recreated.
    (
      if [[ -z "$__apimes_logical_cwd" ]]; then
        printf 'APIMes Studio: OMP cannot start because no terminal working directory is available. Open a new terminal in an existing directory.\\n' >&2
        return 1
      fi
      if ! builtin cd -P -- "$__apimes_logical_cwd" 2>/dev/null; then
        printf 'APIMes Studio: OMP cannot access the terminal working directory "%s". Open a new terminal in an existing directory.\\n' "$__apimes_logical_cwd" >&2
        return 1
      fi
      __apimes_omp_invoke "$__apimes_use_extension" "$@"
    )
  else
    __apimes_omp_invoke "$__apimes_use_extension" "$@"
  fi
}
if [[ -n "\${APIMES_STUDIO_OMP_STATUS_EXTENSION:-}" ]]; then
  # Why the function reserved word: it suppresses alias expansion of the name, which
  # an \`alias omp\` otherwise rewrites at parse time, aborting the rest of the file.
  function omp { __apimes_omp "$@"; }
fi
`
}

export function getPowerShellOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join(', ')
  return `# Why: OMP does not auto-load APIMes Studio's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
function Global:__ApimesOmpShouldSkipExtension {
    param([string]$Name)
    $skip = @("help", "--help", "-h", "--version", "-v") + @(${subcommands})
    return $skip -contains $Name
}
if ($env:APIMES_STUDIO_OMP_STATUS_EXTENSION) {
    function Global:omp {
        $apimesUseExtension = -not (__ApimesOmpShouldSkipExtension -Name ([string]($args[0])))
        $apimesStatus = 0
        $apimesCommand = Get-Command omp -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $apimesCommand) {
            Write-Error "omp executable not found"
            $apimesStatus = 127
        } elseif ($apimesUseExtension -and $env:APIMES_STUDIO_OMP_STATUS_EXTENSION -and
            (Test-Path -LiteralPath $env:APIMES_STUDIO_OMP_STATUS_EXTENSION)) {
            if ($args.Count -gt 0 -and $args[0] -eq "launch") {
                $apimesLaunchArgs = @($args | Select-Object -Skip 1)
                & $apimesCommand.Source launch --extension $env:APIMES_STUDIO_OMP_STATUS_EXTENSION @apimesLaunchArgs
            } else {
                & $apimesCommand.Source --extension $env:APIMES_STUDIO_OMP_STATUS_EXTENSION @args
            }
            $apimesStatus = $LASTEXITCODE
        } else {
            & $apimesCommand.Source @args
            $apimesStatus = $LASTEXITCODE
        }

        $global:LASTEXITCODE = $apimesStatus
    }
}
`
}
