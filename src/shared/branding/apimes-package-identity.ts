// The names an installed build goes by. APIMes Studio release builds are packaged by
// config/apimes-builder.config.cjs; upstream's "Orca" identity stays for upstream's own suites.
import { displayName } from './apimes-display-name.json'
import { isApimesForkActive } from './apimes-fork-mode'

export type PackagedProductIdentity = {
  /** Name shown in menus and the macOS menu bar. productName stays the bundle/Keychain name. */
  displayName: string
  /** App bundle, Windows executable and install folder name (electron-builder productFilename). */
  productName: string
  /** macOS bundle identifier / electron-builder appId. */
  bundleId: string
  /** deb/rpm package name. */
  linuxPackageName: string
  /** Linux Electron binary; also names the .desktop file, hicolor icons and MIME package file. */
  linuxExecutableName: string
  /** Folder under the platform's app-data root (~/.config, ~/Library/Application Support,
   *  %APPDATA%) that holds settings, databases and the single-instance lock. */
  userDataFolderName: string
}

const UPSTREAM_PACKAGE_IDENTITY: PackagedProductIdentity = {
  displayName: 'Orca',
  productName: 'Orca',
  bundleId: 'com.stablyai.orca',
  linuxPackageName: 'orca-ide',
  linuxExecutableName: 'orca-ide',
  userDataFolderName: 'orca'
}

// Keep in sync with config/apimes-builder.config.cjs (asserted by apimes-package-identity.test.ts).
export const APIMES_PACKAGE_IDENTITY: PackagedProductIdentity = {
  displayName,
  productName: 'APIMes Studio',
  bundleId: 'com.apimes.studio',
  linuxPackageName: 'apimes-studio',
  // Own names, so APIMes Studio installs and runs next to Orca: no shared deb files, settings,
  // databases or single-instance lock.
  linuxExecutableName: 'apimes-studio',
  userDataFolderName: 'apimes-studio'
}

export function packagedProductIdentity(): PackagedProductIdentity {
  return isApimesForkActive() ? APIMES_PACKAGE_IDENTITY : UPSTREAM_PACKAGE_IDENTITY
}
