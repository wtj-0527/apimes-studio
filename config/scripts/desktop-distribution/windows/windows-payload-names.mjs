// APIMes fork layer (docs/apimes/FORK.md): the Windows payload names the release wrapper
// (config/apimes-builder.config.cjs) produces, shared by the signing preflight and batch scripts.
export const WINDOWS_APP_EXE = 'APIMes Studio.exe'
export const WINDOWS_UNINSTALLER_REL_PATH = 'uninstaller/apimes-studio-uninstaller.exe'
export const WINDOWS_REQUIRED_BIN_FILES = [
  'resources/bin/apimes.exe',
  'resources/bin/apimes-studio-agent-hook.exe',
  'resources/bin/apimes-studio-terminal-host.exe'
]

/** The NSIS installer the release wrapper names per version (latest.yml lists it by this name). */
export function windowsInstallerName(arch, version) {
  return `apimes-studio-${version}-windows-${arch}-setup.exe`
}
