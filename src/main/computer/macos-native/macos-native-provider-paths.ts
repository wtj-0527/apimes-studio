import { existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  currentWorkerEntryLayout,
  resolveDevCheckoutRoot
} from '../../worker-threads/worker-thread-entry-path'

export function macOSComputerUseAppCandidates(): string[] {
  const override = process.env.APIMES_STUDIO_COMPUTER_MACOS_HELPER_APP_PATH
  const layout = currentWorkerEntryLayout(__dirname)
  const packaged = layout.resourcesPath
    ? [join(layout.resourcesPath, 'APIMes Studio Computer Use.app')]
    : []
  // Resolve dev builds from the bundle dir (never process.cwd()), and omit them in packaged builds.
  const checkoutRoot = resolveDevCheckoutRoot(layout)
  const dev = checkoutRoot
    ? [
        join(
          checkoutRoot,
          'native/computer-use-macos/.build/release/APIMes Studio Computer Use.app'
        )
      ]
    : []
  return [...(override ? [override] : []), ...packaged, ...dev]
}

export function resolveMacOSComputerUseAppPath(): string | null {
  return macOSComputerUseAppCandidates().find((candidate) => existsSync(candidate)) ?? null
}

export function resolveMacOSComputerUseExecutablePath(): string | null {
  const appPath = resolveMacOSComputerUseAppPath()
  if (!appPath) {
    return null
  }
  const executablePath = join(appPath, 'Contents', 'MacOS', 'apimes-studio-computer-use-macos')
  return existsSync(executablePath) ? executablePath : null
}
