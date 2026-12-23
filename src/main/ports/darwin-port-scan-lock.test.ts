import { closeSync, openSync, constants } from 'node:fs'
import { expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../shared/branding/apimes-fork-mode'
import { openDarwinPortScanLock } from './darwin-port-scan-lock'

it.skipIf(process.platform !== 'darwin')(
  'excludes a legacy port scanner in both acquisition orders',
  () => {
    setApimesUpstreamTestMode(true)
    openDarwinPortScanLock('listeners')!.forEach(closeSync)
    setApimesUpstreamTestMode(false)
    const openLegacy = () =>
      openSync(
        `/private/var/tmp/orca-port-scan-${process.getuid!()}/listeners`,
        constants.O_RDWR | constants.O_NONBLOCK | constants.O_NOFOLLOW | 0x20
      )
    try {
      const locks = openDarwinPortScanLock('listeners')!
      try {
        expect(locks).toHaveLength(2)
        expect(openLegacy).toThrow(expect.objectContaining({ code: 'EAGAIN' }))
      } finally {
        locks.forEach(closeSync)
      }
      const old = openLegacy()
      try {
        expect(() => openDarwinPortScanLock('listeners')).toThrow(
          expect.objectContaining({ code: 'EAGAIN' })
        )
      } finally {
        closeSync(old)
      }
    } finally {
      setApimesUpstreamTestMode(true)
    }
  }
)
