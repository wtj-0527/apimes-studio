import { describe, expect, it } from 'vitest'
import { describeDeviceOs, type DeviceOsSources } from './apimes-device-os'

const base: DeviceOsSources = {
  platform: 'linux',
  kernelRelease: '6.18.0',
  systemVersion: null,
  readOsRelease: () => null
}

describe('describeDeviceOs', () => {
  it('names the Linux distribution and version from os-release', () => {
    const osRelease = 'NAME="Ubuntu"\nVERSION_ID="26.04"\nPRETTY_NAME="Ubuntu 26.04 LTS"\n'
    expect(describeDeviceOs({ ...base, readOsRelease: () => osRelease })).toBe('Ubuntu 26.04 LTS')
    expect(describeDeviceOs({ ...base, readOsRelease: () => 'NAME=Arch Linux\n' })).toBe(
      'Arch Linux'
    )
    expect(describeDeviceOs(base)).toBe('Linux')
  })

  it('names the macOS product version, not the Darwin kernel', () => {
    expect(
      describeDeviceOs({
        ...base,
        platform: 'darwin',
        kernelRelease: '24.2.0',
        systemVersion: '15.2.0'
      })
    ).toBe('macOS 15.2')
    expect(
      describeDeviceOs({
        ...base,
        platform: 'darwin',
        kernelRelease: '25.1.0',
        systemVersion: '26.1'
      })
    ).toBe('macOS 26.1')
  })

  it('tells Windows 11 from Windows 10 by build', () => {
    expect(
      describeDeviceOs({
        ...base,
        platform: 'win32',
        kernelRelease: '10.0.22631',
        systemVersion: null
      })
    ).toBe('Windows 11')
    expect(
      describeDeviceOs({
        ...base,
        platform: 'win32',
        kernelRelease: '10.0.19045',
        systemVersion: null
      })
    ).toBe('Windows 10')
  })
})
