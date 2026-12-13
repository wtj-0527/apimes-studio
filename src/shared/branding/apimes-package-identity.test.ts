import { createRequire } from 'node:module'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import { APIMES_PACKAGE_IDENTITY, packagedProductIdentity } from './apimes-package-identity'

const require = createRequire(import.meta.url)

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('packaged product identity', () => {
  it('is APIMes Studio in APIMes builds', () => {
    expect(packagedProductIdentity()).toEqual({
      displayName: 'APIMes',
      productName: 'APIMes Studio',
      bundleId: 'com.apimes.studio',
      linuxPackageName: 'apimes-studio',
      linuxExecutableName: 'apimes-studio',
      userDataFolderName: 'apimes-studio'
    })
  })

  it('stays Orca for upstream suites', () => {
    setApimesUpstreamTestMode(true)
    expect(packagedProductIdentity().productName).toBe('Orca')
    expect(packagedProductIdentity().userDataFolderName).toBe('orca')
    expect(packagedProductIdentity().linuxExecutableName).toBe('orca-ide')
  })

  it('matches what the APIMes Studio release config packages', () => {
    const config = require('../../../config/apimes-builder.config.cjs')
    expect(config.productName).toBe(APIMES_PACKAGE_IDENTITY.productName)
    expect(config.appId).toBe(APIMES_PACKAGE_IDENTITY.bundleId)
    expect(config.win.executableName).toBe(APIMES_PACKAGE_IDENTITY.productName)
    expect(config.deb.packageName).toBe(APIMES_PACKAGE_IDENTITY.linuxPackageName)
    expect(JSON.stringify(config.mac.extendInfo)).not.toMatch(/\bOrca\b/)
    expect(config.mac.extendInfo.LSHasLocalizedDisplayName).toBe(true)
    expect(config.linux.desktop.entry.Name).toBe(APIMES_PACKAGE_IDENTITY.displayName)
    // Nothing installed outside its own folder may collide with an installed Orca.
    expect(config.linux.executableName).toBe(APIMES_PACKAGE_IDENTITY.linuxExecutableName)
    expect(config.linux.desktop.entry.StartupWMClass).toBe(
      APIMES_PACKAGE_IDENTITY.linuxExecutableName
    )
    expect(config.extraMetadata.name).toBe(APIMES_PACKAGE_IDENTITY.linuxExecutableName)
  })
})
