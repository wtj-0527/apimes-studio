// APIMes fork layer (docs/apimes/FORK.md): Settings → General → Open at login. Bots and automations run
// only while the app does, so a machine that works unattended needs it back after a restart.
// macOS and Windows use Electron's login item; Linux gets an XDG autostart entry, which Electron
// does not write. Unset means the app never touches the login item.
import { app } from 'electron'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { mkdir, rm, writeFile } from 'node:fs/promises'

export const APIMES_AUTOSTART_FILE = 'apimes-studio.desktop'

export type OpenAtLoginDeps = {
  platform: NodeJS.Platform
  packaged: boolean
  setLoginItem: (openAtLogin: boolean) => void
  /** The launcher an autostart entry runs: the AppImage when there is one. */
  executable: string
  autostartDir: string
  writeFile: (path: string, text: string) => Promise<void>
  removeFile: (path: string) => Promise<void>
}

export function apimesOpenAtLoginOn(settings: { apimesOpenAtLogin?: boolean }): boolean {
  return settings.apimesOpenAtLogin === true
}

/** An XDG autostart entry for the launcher; quotes are the Exec key's own escaping. */
export function apimesAutostartEntry(executable: string): string {
  const exec = `"${executable.replace(/(["`$\\])/g, '\\$1')}"`
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=APIMes Studio',
    `Exec=${exec}`,
    'X-GNOME-Autostart-enabled=true',
    ''
  ].join('\n')
}

export async function applyApimesOpenAtLogin(
  on: boolean,
  deps: OpenAtLoginDeps = defaultDeps()
): Promise<void> {
  // A dev build would register the bare Electron binary.
  if (!deps.packaged) {
    return
  }
  if (deps.platform !== 'linux') {
    deps.setLoginItem(on)
    return
  }
  const file = join(deps.autostartDir, APIMES_AUTOSTART_FILE)
  await (on ? deps.writeFile(file, apimesAutostartEntry(deps.executable)) : deps.removeFile(file))
}

function defaultDeps(): OpenAtLoginDeps {
  return {
    platform: process.platform,
    packaged: app.isPackaged,
    setLoginItem: (openAtLogin) => app.setLoginItemSettings({ openAtLogin }),
    executable: process.env.APPIMAGE || process.execPath,
    autostartDir: join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'autostart'),
    writeFile: async (path, text) => {
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, text)
    },
    removeFile: (path) => rm(path, { force: true })
  }
}
