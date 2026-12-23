import { describe, expect, it } from 'vitest'
import { describeDeviceOs, type DeviceOsSources } from './apimes-device-os'

const base: DeviceOsSources = {
  platform: 'linux',
  kernelRelease: '6.18.0',
  systemVersion: null,
  osRelease: null
}

describe('describeDeviceOs', () => {
  it('names the Linux distribution and version from os-release', () => {
    const osRelease = 'NAME="Ubuntu"\nVERSION_ID="26.04"\nPRETTY_NAME="Ubuntu 26.04 LTS"\n'
    expect(describeDeviceOs({ ...base, osRelease })).toBe('Ubuntu 26.04 LTS')
    expect(describeDeviceOs({ ...base, osRelease: 'NAME=Arch Linux\n' })).toBe('Arch Linux')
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

  it('includes product versions in feedback even with an incomplete NT version', () => {
    expect(
      describeDeviceOs(
        { ...base, platform: 'win32', systemVersion: '10.0', kernelRelease: '10.0.22000' },
        true
      )
    ).toBe('Windows 11 (10.0.22000)')
    expect(describeDeviceOs({ ...base, osRelease: 'NAME=Ubuntu\nVERSION_ID="24.04"' }, true)).toBe(
      'Ubuntu 24.04'
    )
    expect(describeDeviceOs({ ...base, platform: 'darwin', systemVersion: '27.3.0' }, true)).toBe(
      'macOS 27.3'
    )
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
