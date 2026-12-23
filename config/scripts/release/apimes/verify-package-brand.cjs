const { strict: assert } = require('node:assert')
const { readdirSync } = require('node:fs')
const config = require('../../../apimes-builder.config.cjs')

const unexpected = new Set()

function checkPath(name) {
  const parts = name.replaceAll('\\', '/').split('/')
  for (const [i, part] of parts.entries()) {
    if (!/(?:^|[^a-z])orca(?:d)?(?:$|[^a-z])/i.test(part)) {
      continue
    }
    if (part === '@orca' && parts[i - 1] === 'node_modules') {
      continue
    }
    if (
      parts.includes('plugins') &&
      (/^orca(?:-[\w-]+)?\.d\.ts$/.test(part) ||
        /^stablyai\.orca-[\w-]+$/.test(part) ||
        [
          'orca-marketplace.json',
          'orca-plugin.json',
          'orca-test-hooks.mjs',
          'orca-test-register.mjs',
          'orca-testing.mjs',
          'orca-runtime.mjs'
        ].includes(part))
    ) {
      continue
    }
    unexpected.add(name)
    return
  }
}
assert.equal(config.productName, 'APIMes Studio')
assert.equal(config.extraMetadata.author.name, config.productName)
assert.equal(config.extraMetadata.homepage, 'https://apimes.com')
assert.equal(config.nsis.uninstallUrlInfoAbout, config.extraMetadata.homepage)
assert.equal(config.linux.maintainer, config.productName)
const { displayName } = config.extraMetadata
assert.equal(displayName, 'APIMes')
assert.equal(config.win.executableName, config.productName)
assert.equal(config.appId, 'com.apimes.studio')
assert.equal(config.deb.packageName, 'apimes-studio')
assert.equal(config.nsis.shortcutName, displayName)
assert.equal(config.nsis.uninstallDisplayName, displayName)
assert.equal(config.linux.desktop.entry.Name, displayName)
for (const text of [
  config.linux.synopsis,
  config.linux.description,
  config.extraMetadata.description
]) {
  assert.ok(text.startsWith(`${displayName} `) && !text.includes(config.productName), text)
}
assert.doesNotMatch(
  JSON.stringify([
    config.extraMetadata,
    config.nsis.uninstallDisplayName,
    config.linux.description,
    config.linux.desktop,
    config.mac.extendInfo,
    config.win.publisherName
  ]),
  /\borca\b|stablyai/i
)
for (const platform of [config.win, config.mac, config.linux]) {
  checkPath(platform.artifactName || '')
  for (const file of platform.extraResources) {
    checkPath(typeof file === 'string' ? file : (file.to ?? file.from))
  }
}
if (process.argv[2]) {
  for (const file of readdirSync(process.argv[2], { recursive: true })) {
    checkPath(file)
  }
}

if (unexpected.size) {
  throw new Error(
    `Unexpected package names (${unexpected.size}):\n${[...unexpected].sort().join('\n')}`
  )
}
