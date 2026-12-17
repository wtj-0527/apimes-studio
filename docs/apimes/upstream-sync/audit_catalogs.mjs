import { readFileSync, readdirSync } from 'node:fs'
import { registerHooks } from 'node:module'

registerHooks({
  resolve(name, context, next) {
    return next(name === './apimes-fork-mode' ? `${name}.ts` : name, context)
  }
})
const { APIMES_BRAND_POST_PROCESSOR: brand } =
  await import('../../../src/shared/branding/apimes-brand.ts')

const legacy = 'or' + 'ca'
const settings = 'auto.components.settings.'
const manifestKeys = new Set(
  [
    'PluginInstallDialog.localHelp',
    'pluginError.installManifestInvalid',
    'pluginError.installManifestMissing',
    'pluginError.installReservedIdentity',
    'pluginError.invalidManifest',
    'pluginError.invalidManifestMissing'
  ].map((key) => settings + key)
)

let checked = 0
function inspect(file, key, value) {
  if (typeof value !== 'string') {
    for (const [name, child] of Object.entries(value ?? {})) {
      inspect(file, key ? `${key}.${name}` : name, child)
    }
    return
  }

  checked++
  let output = brand.process(value)
  if (file.startsWith('src/renderer/src/i18n/locales/')) {
    if (manifestKeys.has(key)) {
      output = output.replace(`${legacy}-plugin.json`, '')
    }
    if (key === `${settings}pluginError.installReservedIdentity`) {
      output = output.replace(new RegExp(`["“「]${legacy}-["”」]`), '')
    }
    if (key === `${settings}PluginMarketplaceSourceDialog.urlDescription`) {
      output = output.replace(`${legacy}-catalog.json`, '')
    }
  }
  if (output.toLowerCase().includes(legacy)) {
    console.error(file, key, output)
    process.exitCode = 1
  }
}

for (const dir of [
  'mobile/src/i18n/locales',
  'src/renderer/src/i18n/locales',
  'mobile/src/i18n/apimes-locale-fill',
  'src/shared/branding/apimes-locale-fill'
]) {
  for (const name of readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    const file = `${dir}/${name}`
    inspect(file, '', JSON.parse(readFileSync(file, 'utf8')))
  }
}
console.log('Checked translation strings', checked)
