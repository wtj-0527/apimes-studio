import { join } from 'node:path'
import { cliCommandName } from '../../../shared/branding/mes-machine-names'

// Why `orca-ide` on Linux: GNOME Orca ships /usr/bin/orca, so the CLI never claims that name.
// Mes fork layer: APIMes Studio's launchers are `apimes-studio` on every platform (cliCommandName).
export function linuxCliCommandName(): string {
  return cliCommandName('orca-ide')
}

// Keep path-only callers independent of cli-installer's Electron dependency.
export function getBundledLauncherPath(
  platform: NodeJS.Platform,
  resourcesPath: string
): string | null {
  if (platform === 'darwin') {
    return join(resourcesPath, 'bin', cliCommandName('orca'))
  }
  if (platform === 'linux') {
    return join(resourcesPath, 'bin', linuxCliCommandName())
  }
  if (platform === 'win32') {
    return join(resourcesPath, 'bin', cliCommandName('orca.exe'))
  }
  return null
}
