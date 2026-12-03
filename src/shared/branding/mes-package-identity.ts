// The names an installed build goes by. APIMes Studio release builds are packaged by
// config/apimes-builder.config.cjs; upstream's "Orca" identity stays for upstream's own suites.
import { isMesForkActive } from './mes-fork-mode'

export type PackagedProductIdentity = {
  /** App bundle, Windows executable and install folder name (electron-builder productFilename). */
  productName: string
  /** macOS bundle identifier / electron-builder appId. */
  bundleId: string
  /** deb/rpm package name. */
  linuxPackageName: string
}

const UPSTREAM_PACKAGE_IDENTITY: PackagedProductIdentity = {
  productName: 'Orca',
  bundleId: 'com.stablyai.orca',
  linuxPackageName: 'orca-ide'
}

// Keep in sync with config/apimes-builder.config.cjs (asserted by mes-package-identity.test.ts).
export const APIMES_PACKAGE_IDENTITY: PackagedProductIdentity = {
  productName: 'APIMes Studio',
  bundleId: 'com.apimes.studio',
  linuxPackageName: 'apimes-studio'
}

export function packagedProductIdentity(): PackagedProductIdentity {
  return isMesForkActive() ? APIMES_PACKAGE_IDENTITY : UPSTREAM_PACKAGE_IDENTITY
}
