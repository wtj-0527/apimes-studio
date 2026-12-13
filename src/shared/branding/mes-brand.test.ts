import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOrcaI18n } from '../i18n/orca-i18n-instance'
import { applyMesAgentBrand, applyMesBrand } from './mes-brand'
import { setMesUpstreamTestMode } from './mes-fork-mode'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

describe('applyMesBrand', () => {
  it('renames the upstream product in copy', () => {
    expect(applyMesBrand('Open Orca')).toBe('Open APIMes')
    expect(applyMesBrand("Orca's bots")).toBe("APIMes's bots")
    expect(applyMesBrand('打开 Orca 设置')).toBe('打开 APIMes 设置')
    expect(applyMesBrand('ORCA')).toBe('APIMes')
  })

  it('keeps the name earlier builds wrote for agents and into their files', () => {
    expect(applyMesAgentBrand('Managed by Orca. Do not edit.')).toBe(
      'Managed by APIMes Studio. Do not edit.'
    )
  })

  it('names the host daemon apimes-studiod in copy', () => {
    expect(applyMesBrand('as Orca’s Node server (orcad) does')).toBe(
      'as APIMes’s Node server (apimes-studiod) does'
    )
    expect(applyMesBrand('Close Orca and orcad, then read apimes-studiod.log.')).toBe(
      'Close APIMes and apimes-studiod, then read apimes-studiod.log.'
    )
    expect(applyMesBrand('Node 服务器（orcad）')).toBe('Node 服务器（apimes-studiod）')
    expect(applyMesBrand('~/.apimes-studio-remote/apimes-studiod-1.0.0/x')).toBe(
      '~/.apimes-studio-remote/apimes-studiod-1.0.0/x'
    )
  })

  it('keeps identifiers that are not brand copy', () => {
    expect(applyMesBrand('/usr/bin/orca and orca-dev serve')).toBe(
      '/usr/bin/orca and orca-dev serve'
    )
    expect(applyMesBrand('orcad.migration.v1, apimes-studio-sidecar and orca.yaml.bak')).toBe(
      'orcad.migration.v1, apimes-studio-sidecar and apimes-studio.yaml.bak'
    )
    expect(applyMesBrand('onorca.dev')).toBe('onorca.dev')
    expect(applyMesBrand('OrcaLinkPreview')).toBe('OrcaLinkPreview')
    expect(applyMesBrand('Set APIMES_STUDIO_TERMINAL_LIMIT, see ORCA-20')).toBe(
      'Set APIMES_STUDIO_TERMINAL_LIMIT, see ORCA-20'
    )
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

  it('names the cloud account as the APIMes account', () => {
    expect(applyMesBrand('Sign in to Orca')).toBe('Sign in to APIMes')
    expect(applyMesBrand('Sign in to Orca again to load artifacts.')).toBe(
      'Sign in to APIMes again to load artifacts.'
    )
    expect(applyMesBrand('Reconnect your Orca account before sharing.')).toBe(
      'Reconnect your APIMes account before sharing.'
    )
    expect(applyMesBrand('Orca Account')).toBe('APIMes Account')
    expect(applyMesBrand('Sign in to Orca Cloud to connect Slack.')).toBe(
      'Sign in to APIMes to connect Slack.'
    )
    expect(applyMesBrand('登录 Orca')).toBe('登录 APIMes')
    expect(applyMesBrand('请重新登录 Orca 账户后再分享')).toBe('请重新登录 APIMes 账户后再分享')
    expect(applyMesBrand('使用你的 Orca 帐户上传产物')).toBe('使用你的 APIMes 账户上传产物')
    expect(applyMesBrand('重新登录 Orca 以加载产物')).toBe('重新登录 APIMes 以加载产物')
    // The app itself keeps its name.
    expect(applyMesBrand('Open Orca')).toBe('Open APIMes')
  })

  it('shows APIMes share links in examples', () => {
    expect(applyMesBrand('https://app.orca.dev/skills/share/…')).toBe(
      'https://share.apimes.com/skills/share/…'
    )
    expect(applyMesBrand('https://app.orca.dev/bots/share/…')).toBe(
      'https://share.apimes.com/bots/share/…'
    )
  })
})

describe('Mes brand post-processor', () => {
  it('applies to catalog entries and inline English fallbacks alike', () => {
    const { translate } = createOrcaI18n({
      loadCatalog: () => undefined,
      englishResources: { greeting: 'Welcome to Orca' }
    })
    expect(translate('greeting', 'Welcome to Orca')).toBe('Welcome to APIMes')
    expect(translate('missing.key', 'Orca is ready')).toBe('APIMes is ready')
    expect(translate('count', '{{n}} Orca bots', { n: 2 })).toBe('2 APIMes bots')
  })
})

describe('upstream test mode', () => {
  it('leaves upstream copy untouched so upstream suites keep their assertions', () => {
    setMesUpstreamTestMode(true)
    expect(applyMesBrand('Open Orca')).toBe('Open Orca')
  })
})
