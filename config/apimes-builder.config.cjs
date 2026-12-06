// APIMes Studio release packaging (Mes fork layer, see docs/mes/FORK.md and
// .github/workflows/apimes-release.yml). It wraps upstream's config instead of editing it, so PR CI
// keeps packaging and smoke-testing the upstream "Orca" layout unchanged and upstream merges stay
// conflict-free. Packaging hooks read names from context.packager.appInfo, so they follow along.
//
// Renamed here: everything a user sees in an installer, Dock, Start menu, Applications folder or
// package manager, plus what would collide with an installed Orca: the Linux binary (and with it
// the .desktop file, icons and MIME file) and the window class. The data folder is renamed at
// runtime (mes-package-identity.ts). macOS helper apps are renamed by config/scripts/release/apimes-helper-rebrand.mjs.
const upstream = require('./electron-builder.config.cjs')

// Keep in sync with src/shared/branding/mes-package-identity.ts (asserted by its unit test).
const APIMES_PACKAGE_IDENTITY = {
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
        ? value.replace(UPSTREAM_BRAND, APIMES_PACKAGE_IDENTITY.productName)
        : value
    ])
  )
}

// The CLI launcher files carry the shell command name, so they become `apimes-studio` too
// (cliCommandName in src/shared/branding/mes-machine-names.ts finds them under that name).
const CLI_COMMAND_NAME = 'apimes-studio'
const CLI_LAUNCHER_RENAMES = {
  'bin/orca': `bin/${CLI_COMMAND_NAME}`,
  'bin/orca-ide': `bin/${CLI_COMMAND_NAME}`,
  'bin/orca.exe': `bin/${CLI_COMMAND_NAME}.exe`
}

function renameCliLaunchers(extraResources) {
  return extraResources.map((resource) => {
    if (typeof resource !== 'object' || resource === null) {
      return resource
    }
    if (resource.to === 'bin/orca.cmd') {
      // Its own copy: the upstream .cmd hard-codes orca.exe.
      return {
        from: `resources/win32/bin/${CLI_COMMAND_NAME}.cmd`,
        to: `bin/${CLI_COMMAND_NAME}.cmd`
      }
    }
    const to = CLI_LAUNCHER_RENAMES[resource.to]
    return to ? { ...resource, to } : resource
  })
}

// Release builds carry their own version (APIMES_VERSION); upstream's package.json version is Orca's.
const version = process.env.APIMES_VERSION

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...upstream,
  appId: APIMES_PACKAGE_IDENTITY.bundleId,
  productName: APIMES_PACKAGE_IDENTITY.productName,
  // Its own scheme (src/shared/branding/mes-machine-names.ts), so orca:// links stay Orca's.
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
    extraResources: renameCliLaunchers(upstream.win.extraResources),
    executableName: APIMES_PACKAGE_IDENTITY.productName,
    // Unsigned until APIMes has a code-signing certificate: no SignPath publisher to verify.
    signtoolOptions: { sign: upstream.win.signtoolOptions.sign },
    verifyUpdateCodeSignature: false
  },
  nsis: { ...upstream.nsis, artifactName: 'apimes-studio-windows-x64-setup.${ext}' },
  mac: {
    ...upstream.mac,
    extraResources: renameCliLaunchers(upstream.mac.extraResources),
    extendInfo: rebrandStrings(upstream.mac.extendInfo),
    target: [{ target: 'dmg', arch: ['arm64', 'x64'] }]
  },
  dmg: { ...upstream.dmg, artifactName: 'apimes-studio-macos-${arch}.${ext}' },
  linux: {
    ...upstream.linux,
    maintainer: 'APIMes',
    extraResources: renameCliLaunchers(upstream.linux.extraResources),
    executableName: APIMES_PACKAGE_IDENTITY.linuxExecutableName,
    desktop: {
      ...upstream.linux.desktop,
      entry: {
        ...upstream.linux.desktop.entry,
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
    artifactName: 'apimes-studio-linux-${arch}.${ext}'
  },
  publish: {
    provider: 'github',
    owner: 'wtj-0527',
    repo: 'apimes-studio',
    releaseType: 'prerelease'
  }
}
