// APIMes Studio release packaging (APIMes fork layer, see docs/apimes/FORK.md and
// .github/workflows/apimes-release.yml). The base config (electron-builder.config.cjs) already
// packages APIMes Studio's identity: product, bundle id, executables, Linux package, window class
// and installer names. This wraps it with what only a release does: its own version, unsigned
// Windows builds, the async macOS notarization, localized macOS bundle names, the official-build
// hash, and publishing to our own releases. macOS helper apps and their identifiers carry APIMes
// names in source; config/scripts/release/apimes-helper-rebrand.mjs renames anything an upstream
// sync brings back and pins the signing team.
const upstream = require('./electron-builder.config.cjs')
const { Arch } = require('electron-builder')
const fs = require('node:fs/promises')
const path = require('node:path')
const { stageCli, stageDir } = require('./scripts/release/apimes/stage-cli.cjs')
const { recordAsarIntegrity } = require('./scripts/release/apimes/asar-integrity.cjs')

// The menu bar, Dock and Finder name; see src/shared/branding/apimes-package-identity.ts.
const DISPLAY_NAME = upstream.extraMetadata.displayName
const stagedPackagers = new WeakSet()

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
  const name = DISPLAY_NAME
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
const homepage = 'https://apimes.com'
const description = `${DISPLAY_NAME} brings AI coding agents, terminals and Git worktrees into one desktop workspace.`

/** @type {import('electron-builder').Configuration} */
module.exports = {
  ...upstream,
  files: [
    ...[upstream.files].flat(),
    '!out/{cli,shared}{,/**/*}',
    { from: stageDir, to: 'out', filter: ['**/*'] }
  ],
  asarUnpack: [...[upstream.asarUnpack].flat(), `${stageDir}/**`],
  beforePack: async (context) => {
    await upstream.beforePack(context)
    if (!stagedPackagers.has(context.packager)) {
      stageCli(context.packager.projectDir)
      stagedPackagers.add(context.packager)
    }
  },
  extraMetadata: {
    ...upstream.extraMetadata,
    homepage,
    description,
    author: { name: 'APIMes Studio', url: homepage },
    ...(version ? { version } : {})
  },
  nsis: { ...upstream.nsis, uninstallUrlInfoAbout: homepage },
  win: {
    ...upstream.win,
    // Unsigned until APIMes has a code-signing certificate: no SignPath publisher to verify.
    signtoolOptions: { sign: upstream.win.signtoolOptions.sign },
    verifyUpdateCodeSignature: false
  },
  mac: {
    ...upstream.mac,
    extendInfo: { ...upstream.mac.extendInfo, LSHasLocalizedDisplayName: true },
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
  linux: {
    ...upstream.linux,
    maintainer: 'APIMes Studio',
    synopsis: `${DISPLAY_NAME} desktop IDE`,
    description,
    target: ['AppImage', 'deb']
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
    releaseType: 'prerelease',
    ...(process.env.APIMES_STUDIO_TEST_PACKAGE === 'true'
      ? { channel: 'test', publishAutoUpdate: false }
      : {})
  }
}
