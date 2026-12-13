// APIMes Studio release packaging (APIMes fork layer, see docs/apimes/FORK.md and
// .github/workflows/apimes-release.yml). It wraps upstream's config instead of editing it, so PR CI
// keeps packaging and smoke-testing the upstream "Orca" layout unchanged and upstream merges stay
// conflict-free. Packaging hooks read names from context.packager.appInfo, so they follow along.
//
// Renamed here: everything a user sees in an installer, Dock, Start menu, Applications folder or
// package manager, plus what would collide with an installed Orca: the Linux binary (and with it
// the .desktop file, icons and MIME file) and the window class. The data folder is renamed at
// runtime (apimes-package-identity.ts). macOS helper apps are renamed by config/scripts/release/apimes-helper-rebrand.mjs.
const upstream = require('./electron-builder.config.cjs')
const { Arch } = require('electron-builder')
const fs = require('node:fs/promises')
const path = require('node:path')
const { recordAsarIntegrity } = require('./scripts/release/apimes/asar-integrity.cjs')

// Keep in sync with src/shared/branding/apimes-package-identity.ts (asserted by its unit test).
const APIMES_PACKAGE_IDENTITY = {
  displayName: 'APIMes',
  productName: 'APIMes Studio',
  bundleId: 'com.apimes.studio',
  linuxPackageName: 'apimes-studio',
  linuxExecutableName: 'apimes-studio'
}

const UPSTREAM_BRAND = /\bOrca\b/g

function rebrandStrings(record) {
  return Object.fromEntries(
    Object.entries(record).map(([key, value]) => [
      key,
      typeof value === 'string'
        ? value.replace(UPSTREAM_BRAND, APIMES_PACKAGE_IDENTITY.displayName)
        : value
    ])
  )
}

// The menu bar, Dock and Finder show the short name. CFBundleName itself stays the bundle name:
// Electron finds its helper apps and the Keychain "Safe Storage" entry through it, so renaming it
// would break launches and lose saved secrets. Localized names are display-only.
async function writeLocalizedBundleName(context) {
  const resources = path.join(
    context.appOutDir,
    `${context.packager.appInfo.productFilename}.app`,
    'Contents',
    'Resources'
  )
  const name = APIMES_PACKAGE_IDENTITY.displayName
  const strings = `CFBundleName = "${name}";\nCFBundleDisplayName = "${name}";\n`
  const entries = await fs.readdir(resources)
  const lprojs = entries.filter((entry) => entry.endsWith('.lproj'))
  for (const required of ['en.lproj', 'zh_CN.lproj']) {
    if (!lprojs.includes(required)) {
      lprojs.push(required)
    }
  }
  for (const lproj of lprojs) {
    await fs.mkdir(path.join(resources, lproj), { recursive: true })
    await fs.writeFile(path.join(resources, lproj, 'InfoPlist.strings'), strings)
  }
}

// Release builds carry their own version (APIMES_VERSION); upstream's package.json version is Orca's.
const version = process.env.APIMES_VERSION

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...upstream,
  appId: APIMES_PACKAGE_IDENTITY.bundleId,
  productName: APIMES_PACKAGE_IDENTITY.productName,
  // Its own scheme (src/shared/branding/apimes-machine-names.ts), so orca:// links stay Orca's.
  protocols: [{ name: APIMES_PACKAGE_IDENTITY.productName, schemes: ['apimes-studio'] }],
  extraMetadata: {
    ...upstream.extraMetadata,
    // Electron names the Linux window class (WM_CLASS) after the package name.
    name: APIMES_PACKAGE_IDENTITY.linuxExecutableName,
    desktopName: `${APIMES_PACKAGE_IDENTITY.linuxExecutableName}.desktop`,
    ...(version ? { version } : {})
  },
  win: {
    ...upstream.win,
    executableName: APIMES_PACKAGE_IDENTITY.productName,
    // Unsigned until APIMes has a code-signing certificate: no SignPath publisher to verify.
    signtoolOptions: { sign: upstream.win.signtoolOptions.sign },
    verifyUpdateCodeSignature: false
  },
  // Installer names carry the version (apimes-studio-<version>-<os>-<arch>), so a downloaded file says which build it is.
  nsis: { ...upstream.nsis, artifactName: 'apimes-studio-${version}-windows-x64-setup.${ext}' },
  mac: {
    ...upstream.mac,
    extendInfo: { ...rebrandStrings(upstream.mac.extendInfo), LSHasLocalizedDisplayName: true },
    // Release CI signs here and submits the dmgs to Apple without waiting (apimes-release.yml); the
    // scheduled apimes-mac-notarize.yml publishes them once Apple accepts. A first notarization can
    // take hours, and waiting here held Linux and Windows back with it.
    ...(process.env.APIMES_STUDIO_MAC_NOTARIZE_ASYNC === '1' ? { notarize: false } : {}),
    // The zip is the auto-update payload (latest-mac.yml); its name keeps it off the download list.
    artifactName: 'update-macos-${arch}.${ext}',
    target: [
      { target: 'dmg', arch: ['arm64', 'x64'] },
      { target: 'zip', arch: ['arm64', 'x64'] }
    ]
  },
  dmg: { ...upstream.dmg, artifactName: 'apimes-studio-${version}-macos-${arch}.${ext}' },
  linux: {
    ...upstream.linux,
    maintainer: 'APIMes',
    executableName: APIMES_PACKAGE_IDENTITY.linuxExecutableName,
    desktop: {
      ...upstream.linux.desktop,
      entry: {
        ...upstream.linux.desktop.entry,
        Name: APIMES_PACKAGE_IDENTITY.displayName,
        StartupWMClass: APIMES_PACKAGE_IDENTITY.linuxExecutableName
      }
    },
    target: ['AppImage', 'deb']
  },
  // The AppImage packaging contract only accepts upstream's file name; the workflow renames it.
  appImage: { ...upstream.appImage },
  deb: {
    ...upstream.deb,
    packageName: APIMES_PACKAGE_IDENTITY.linuxPackageName,
    artifactName: 'apimes-studio-${version}-linux-${arch}.${ext}'
  },
  // Linux builds are not signed, and electron-builder skips afterSign then ("no signing
  // occurred"), so their hash is recorded once packing is done; nothing changes app.asar later.
  afterPack: async (context) => {
    if (typeof upstream.afterPack === 'function') {
      await upstream.afterPack(context)
    }
    if (context.electronPlatformName === 'linux') {
      await recordAsarIntegrity(context, Arch[context.arch])
    }
    if (context.electronPlatformName === 'darwin' || context.electronPlatformName === 'mas') {
      await writeLocalizedBundleName(context)
    }
  },
  // The hash APIMes checks running apps against (official build); see asar-integrity.cjs.
  afterSign: async (context) => {
    if (typeof upstream.afterSign === 'function') {
      await upstream.afterSign(context)
    }
    await recordAsarIntegrity(context, Arch[context.arch])
  },
  publish: {
    provider: 'github',
    owner: 'wtj-0527',
    repo: 'apimes-studio',
    releaseType: 'prerelease'
  }
}
