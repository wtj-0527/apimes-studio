import { orcaMarkerText } from '../../../shared/branding/apimes-machine-names'
// Typed OMP needs Orca's status extension explicitly; preserve PI_CODING_AGENT_DIR as the user's mutable auth/config/session home.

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
__apimes_studio_omp_should_skip_extension() {
  case "\${1:-}" in
    'help'|'--help'|'-h'|'--version'|'-v') return 0 ;;
    ${subcommands}) return 0 ;;
  esac
  return 1
}
__apimes_studio_omp_cwd_is_usable() {
  local __apimes_studio_physical_cwd
  [[ -x . ]] || return 1
  if [[ -n "\${PWD:-}" && -d "\${PWD:-}" ]]; then
    [[ "\${PWD}" -ef . ]]
  else
    # Why compare the path: shell builtins can print a cached path for a deleted cwd.
    __apimes_studio_physical_cwd="$(builtin pwd -P 2>/dev/null)" || return 1
    [[ -d "$__apimes_studio_physical_cwd" && "$__apimes_studio_physical_cwd" -ef . ]]
  fi
}
__apimes_studio_omp_invoke() {
  local __apimes_studio_use_extension="$1"
  shift
  if [[ $__apimes_studio_use_extension -eq 1 && -n "\${APIMES_STUDIO_OMP_STATUS_EXTENSION:-}" && -f "\${APIMES_STUDIO_OMP_STATUS_EXTENSION}" ]]; then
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
__apimes_studio_omp() {
  local __apimes_studio_use_extension=1
  __apimes_studio_omp_should_skip_extension "\${1:-}" && __apimes_studio_use_extension=0
  if ! __apimes_studio_omp_cwd_is_usable; then
    local __apimes_studio_logical_cwd="\${PWD:-\${APIMES_STUDIO_WORKTREE_PATH:-\${APIMES_STUDIO_ROOT_PATH:-}}}"
    # Why: a restored shell can retain the deleted directory inode after its path is recreated.
    (
      if [[ -z "$__apimes_studio_logical_cwd" ]]; then
        printf '${orcaMarkerText('Orca')}: OMP cannot start because no terminal working directory is available. Open a new terminal in an existing directory.\\n' >&2
        return 1
      fi
      if ! builtin cd -P -- "$__apimes_studio_logical_cwd" 2>/dev/null; then
        printf '${orcaMarkerText('Orca')}: OMP cannot access the terminal working directory "%s". Open a new terminal in an existing directory.\\n' "$__apimes_studio_logical_cwd" >&2
        return 1
      fi
      __apimes_studio_omp_invoke "$__apimes_studio_use_extension" "$@"
    )
  else
    __apimes_studio_omp_invoke "$__apimes_studio_use_extension" "$@"
  fi
}
if [[ -n "\${APIMES_STUDIO_OMP_STATUS_EXTENSION:-}" ]]; then
  # Why the function reserved word: it suppresses alias expansion of the name, which
  # an \`alias omp\` otherwise rewrites at parse time, aborting the rest of the file.
  function omp { __apimes_studio_omp "$@"; }
fi
`
}

export function getPowerShellOmpShellWrapper(): string {
  const subcommands = OMP_SUBCOMMANDS.map((value) => `'${value}'`).join(', ')
  return `# Why: OMP does not auto-load APIMes Studio's managed status extension; wrap only
# interactive launch invocations so subcommands such as \`omp config\` keep
# their normal argv shape.
function Global:__ApimesStudioOmpShouldSkipExtension {
    param([string]$Name)
    $skip = @("help", "--help", "-h", "--version", "-v") + @(${subcommands})
    return $skip -contains $Name
}
if ($env:APIMES_STUDIO_OMP_STATUS_EXTENSION) {
    function Global:omp {
        $apimesStudioUseExtension = -not (__ApimesStudioOmpShouldSkipExtension -Name ([string]($args[0])))
        $apimesStudioStatus = 0
        $apimesStudioCommand = Get-Command omp -CommandType Application,ExternalScript -ErrorAction SilentlyContinue | Select-Object -First 1
        if (-not $apimesStudioCommand) {
            Write-Error "omp executable not found"
            $apimesStudioStatus = 127
        } elseif ($apimesStudioUseExtension -and $env:APIMES_STUDIO_OMP_STATUS_EXTENSION -and
            (Test-Path -LiteralPath $env:APIMES_STUDIO_OMP_STATUS_EXTENSION)) {
            if ($args.Count -gt 0 -and $args[0] -eq "launch") {
                $apimesStudioLaunchArgs = @($args | Select-Object -Skip 1)
                & $apimesStudioCommand.Source launch --extension $env:APIMES_STUDIO_OMP_STATUS_EXTENSION @apimesStudioLaunchArgs
            } else {
                & $apimesStudioCommand.Source --extension $env:APIMES_STUDIO_OMP_STATUS_EXTENSION @args
            }
            $apimesStudioStatus = $LASTEXITCODE
        } else {
            & $apimesStudioCommand.Source @args
            $apimesStudioStatus = $LASTEXITCODE
        }

        $global:LASTEXITCODE = $apimesStudioStatus
    }
}
`
}
