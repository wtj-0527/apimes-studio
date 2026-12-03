import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from './mes-fork-mode'
import { APIMES_PACKAGE_IDENTITY, packagedProductIdentity } from './mes-package-identity'

const require = createRequire(import.meta.url)

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('packaged product identity', () => {
  it('is APIMes Studio in Mes builds', () => {
    expect(packagedProductIdentity()).toEqual({
      productName: 'APIMes Studio',
      bundleId: 'com.apimes.studio',
      linuxPackageName: 'apimes-studio'
    })
  })

  it('stays Orca for upstream suites', () => {
    setMesUpstreamTestMode(true)
    expect(packagedProductIdentity().productName).toBe('Orca')
  })

  it('matches what the APIMes Studio release config packages', () => {
    const config = require('../../../config/apimes-builder.config.cjs')
    expect(config.productName).toBe(APIMES_PACKAGE_IDENTITY.productName)
    expect(config.appId).toBe(APIMES_PACKAGE_IDENTITY.bundleId)
    expect(config.win.executableName).toBe(APIMES_PACKAGE_IDENTITY.productName)
    expect(config.deb.packageName).toBe(APIMES_PACKAGE_IDENTITY.linuxPackageName)
    expect(JSON.stringify(config.mac.extendInfo)).not.toMatch(/\bOrca\b/)
  })
})
