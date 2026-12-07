import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOrcaI18n } from '../i18n/orca-i18n-instance'
import { applyMesBrand } from './mes-brand'
import { setMesUpstreamTestMode } from './mes-fork-mode'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('applyMesBrand', () => {
  it('renames the upstream product in copy', () => {
    expect(applyMesBrand('Open Orca')).toBe('Open APIMes Studio')
    expect(applyMesBrand("Orca's bots")).toBe("APIMes Studio's bots")
    expect(applyMesBrand('打开 Orca 设置')).toBe('打开 APIMes Studio 设置')
  })

  it('keeps identifiers that are not brand copy', () => {
    expect(applyMesBrand('/usr/bin/orca and orca-dev serve')).toBe(
      '/usr/bin/orca and orca-dev serve'
    )
    expect(applyMesBrand('orcad, orca-sidecar and orca.yaml.bak')).toBe(
      'orcad, orca-sidecar and apimes-studio.yaml.bak'
    )
    expect(applyMesBrand('onorca.dev')).toBe('onorca.dev')
    expect(applyMesBrand('OrcaLinkPreview')).toBe('OrcaLinkPreview')
  })
})

describe('the CLI command in copy', () => {
  it('names APIMes Studio’s command wherever upstream copy runs `orca`', () => {
    expect(applyMesBrand('Run `orca bot list`')).toBe('Run `apimes bot list`')
    expect(applyMesBrand('orca-ide serve --pairing-address <address>')).toBe(
      'apimes serve --pairing-address <address>'
    )
    expect(applyMesBrand('Registered `orca` in PATH; orca --help')).toBe(
      'Registered `apimes` in PATH; apimes --help'
    )
    expect(applyMesBrand('a && orca orchestration check\n(orca.cmd refuses)')).toBe(
      'a && apimes orchestration check\n(apimes.cmd refuses)'
    )
  })
})

describe('folder names and links in copy', () => {
  it('name APIMes Studio’s own folders and scheme, never Orca’s', () => {
    expect(applyMesBrand('Paste an orca://pair?code=... link')).toBe(
      'Paste an apimes-studio://pair?code=... link'
    )
  })

  it('names the bundled skills as APIMes Studio ships them', () => {
    expect(applyMesBrand('Mention /orca-linear')).toBe('Mention /apimes-studio-linear')
    expect(applyMesBrand('the orca-cli skill')).toBe('the apimes-studio-cli skill')
    expect(applyMesBrand('orca-plugin.json')).toBe('orca-plugin.json')
  })
})

describe('Mes brand post-processor', () => {
  it('applies to catalog entries and inline English fallbacks alike', () => {
    const { translate } = createOrcaI18n({
      loadCatalog: () => undefined,
      englishResources: { greeting: 'Welcome to Orca' }
    })
    expect(translate('greeting', 'Welcome to Orca')).toBe('Welcome to APIMes Studio')
    expect(translate('missing.key', 'Orca is ready')).toBe('APIMes Studio is ready')
    expect(translate('count', '{{n}} Orca bots', { n: 2 })).toBe('2 APIMes Studio bots')
  })
})

describe('upstream test mode', () => {
  it('leaves upstream copy untouched so upstream suites keep their assertions', () => {
    setMesUpstreamTestMode(true)
    expect(applyMesBrand('Open Orca')).toBe('Open Orca')
  })
})
