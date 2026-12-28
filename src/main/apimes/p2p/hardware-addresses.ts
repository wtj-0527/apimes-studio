import { access } from 'node:fs/promises'
import { networkInterfaces } from 'node:os'
import { loadWindowsNativeRegistry } from '../../windows/windows-native-registry'

const ADAPTERS = '{4D36E972-E325-11CE-BFC1-08002BE10318}'
const CONTROL = 'SYSTEM\\CurrentControlSet\\Control'
// NCF_VIRTUAL and NCF_PHYSICAL: every Windows network driver declares which it is.
const VIRTUAL = 0x1
const PHYSICAL = 0x4
const MOST_ADAPTERS = 256

type Registry = Pick<ReturnType<typeof loadWindowsNativeRegistry>, 'HK' | 'getRegistryKey'>

/** The connection names, as the user may have renamed them, of adapters that are real hardware. */
export function windowsHardwareNames(registry: Registry): Set<string> {
  const names = new Set<string>()
  const read = (path: string) => {
    try {
      return registry.getRegistryKey(registry.HK.LM, `${CONTROL}\\${path}`)
    } catch {
      return null
    }
  }
  for (let n = 0; n < MOST_ADAPTERS; n++) {
    const adapter = read(`Class\\${ADAPTERS}\\${String(n).padStart(4, '0')}`)
    const kind = adapter?.Characteristics?.value
    const id = adapter?.NetCfgInstanceId?.value
    const device = adapter?.DeviceInstanceID?.value
    if (typeof kind !== 'number' || !(kind & PHYSICAL) || kind & VIRTUAL) {
      continue
    }
    // Devices that software made, whatever their driver says.
    if (typeof id !== 'string' || (typeof device === 'string' && /^(root|swd)\\/i.test(device))) {
      continue
    }
    const name = read(`Network\\${ADAPTERS}\\${id}\\Connection`)?.Name?.value
    if (typeof name === 'string') {
      names.add(name)
    }
  }
  return names
}

async function hardwareNames(names: readonly string[]): Promise<Set<string>> {
  if (process.platform === 'win32') {
    try {
      return windowsHardwareNames(loadWindowsNativeRegistry())
    } catch {
      return new Set()
    }
  }
  if (process.platform === 'darwin') {
    return new Set(names.filter((name) => /^en\d+$/.test(name)))
  }
  const known = await Promise.all(
    names.map((name) =>
      access(`/sys/class/net/${name.split(':')[0]}/device`).then(
        () => [name],
        () => []
      )
    )
  )
  return new Set(known.flat())
}

/** This computer's addresses on real network hardware. One it can't place is left out. */
export async function hardwareAddresses(): Promise<Set<string>> {
  const interfaces = networkInterfaces()
  const names = await hardwareNames(Object.keys(interfaces))
  return new Set(
    Object.entries(interfaces).flatMap(([name, addresses]) =>
      names.has(name) ? (addresses ?? []).map(({ address }) => address.toLowerCase()) : []
    )
  )
}
