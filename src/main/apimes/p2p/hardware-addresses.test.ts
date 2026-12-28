import { expect, it } from 'vitest'
import { windowsHardwareNames } from './hardware-addresses'

const CONTROL = 'SYSTEM\\CurrentControlSet\\Control'
const CLASS = '{4D36E972-E325-11CE-BFC1-08002BE10318}'

// Characteristics as each driver's setup file declares them.
const adapters: [name: string, kind: number, device: string][] = [
  ['WLAN 2', 0x84, 'PCI\\VEN_8086&DEV_2723'],
  ['以太网 3', 0x84, 'USB\\VID_0BDA&PID_8153'],
  ['Ethernet 3', 0x81, 'ROOT\\NET\\0000'],
  ['本地连接 2', 0x1, 'SWD\\WINTUN\\{1}'],
  ['Office', 0x84, 'ROOT\\NET\\0001'],
  ['vEthernet (Default Switch)', 0x29, 'ROOT\\VMS_MP\\0000'],
  ['Unknown', 0x80, 'PCI\\VEN_1']
]

it('tells a Windows VPN from a network card by its driver, whatever either is called', () => {
  const keys = new Map<string, Record<string, { value: unknown }>>()
  adapters.forEach(([name, kind, device], n) => {
    const id = `{adapter-${n}}`
    keys.set(`${CONTROL}\\Class\\${CLASS}\\${String(n * 2).padStart(4, '0')}`, {
      Characteristics: { value: kind },
      NetCfgInstanceId: { value: id },
      DeviceInstanceID: { value: device }
    })
    keys.set(`${CONTROL}\\Network\\${CLASS}\\${id}\\Connection`, { Name: { value: name } })
  })
  const names = windowsHardwareNames({
    HK: { CU: 1, LM: 2 },
    getRegistryKey: (_root, path) => keys.get(path)
  })
  expect([...names]).toEqual(['WLAN 2', '以太网 3'])
})
