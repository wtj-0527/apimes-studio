// APIMes fork layer (docs/apimes/FORK.md): the operating system APIMes Studio reports when it signs in,
// shown on the device's card in APIMes 「我的设备」 (e.g. "Ubuntu 26.04 LTS", "macOS 15.2",
// "Windows 11"). A User-Agent only tells APIMes the family, never the version.
import { readFile } from 'node:fs/promises'
import { release } from 'node:os'

export type DeviceOsSources = {
  platform: NodeJS.Platform
  /** os.release(): the kernel version (Darwin, NT build, Linux). */
  kernelRelease: string
  /** Electron's process.getSystemVersion(): the macOS / Windows product version. */
  systemVersion: string | null
  /** /etc/os-release text, already read (Linux only). */
  osRelease: string | null
}

const MAX_LENGTH = 64

function osReleaseField(text: string, key: string): string | null {
  const line = text.split('\n').find((entry) => entry.startsWith(`${key}=`))
  const value = line
    ?.slice(key.length + 1)
    .trim()
    .replace(/^"|"$/g, '')
  return value ? value : null
}

export function describeDeviceOs(sources: DeviceOsSources, includeBuild = false): string {
  const { platform, kernelRelease, systemVersion } = sources
  if (platform === 'darwin') {
    return systemVersion ? `macOS ${systemVersion.replace(/\.0$/, '')}` : 'macOS'
  }
  if (platform === 'win32') {
    // Windows 11 still reports NT 10.0; its builds start at 22000.
    const version = systemVersion?.split('.')[2] ? systemVersion : kernelRelease
    const build = Number(version.split('.')[2])
    if (!build) {
      return 'Windows'
    }
    const name = build >= 22000 ? 'Windows 11' : 'Windows 10'
    return includeBuild ? `${name} (${version})` : name
  }
  if (platform === 'linux') {
    const text = sources.osRelease
    const name =
      (text &&
        (osReleaseField(text, 'PRETTY_NAME') ??
          [osReleaseField(text, 'NAME') ?? 'Linux', osReleaseField(text, 'VERSION_ID')]
            .filter(Boolean)
            .join(' '))) ||
      'Linux'
    return name.slice(0, MAX_LENGTH)
  }
  return `${platform} ${kernelRelease}`.trim().slice(0, MAX_LENGTH)
}

async function readText(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

export async function currentDeviceOs(includeBuild = false): Promise<string> {
  const osRelease =
    process.platform === 'linux'
      ? ((await readText('/etc/os-release')) ?? (await readText('/usr/lib/os-release')))
      : null
  return describeDeviceOs(
    {
      platform: process.platform,
      kernelRelease: release(),
      // Electron only; plain Node (tests) has no product version.
      systemVersion:
        typeof process.getSystemVersion === 'function' ? process.getSystemVersion() : null,
      osRelease
    },
    includeBuild
  )
}
