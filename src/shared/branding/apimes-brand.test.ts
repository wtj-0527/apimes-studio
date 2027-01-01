import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOrcaI18n } from '../i18n/orca-i18n-instance'
import { applyApimesAgentBrand, applyApimesBrand, verbatim } from './apimes-brand'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

describe('applyApimesBrand', () => {
  it('renames the upstream product in copy', () => {
    expect(applyApimesBrand('Open Orca')).toBe('Open APIMes')
    expect(applyApimesBrand("Orca's bots")).toBe("APIMes's bots")
    expect(applyApimesBrand('打开 Orca 设置')).toBe('打开 APIMes 设置')
    expect(applyApimesBrand('ORCA')).toBe('APIMes')
  })

  it('keeps the name earlier builds wrote for agents and into their files', () => {
    expect(applyApimesAgentBrand('Managed by Orca. Do not edit.')).toBe(
      'Managed by APIMes Studio. Do not edit.'
    )
  })

  it('names the host daemon apimes-studiod in copy', () => {
    expect(applyApimesBrand('as Orca’s Node server (orcad) does')).toBe(
      'as APIMes’s Node server (apimes-studiod) does'
    )
    expect(applyApimesBrand('Close Orca and orcad, then read apimes-studiod.log.')).toBe(
      'Close APIMes and apimes-studiod, then read apimes-studiod.log.'
    )
    expect(applyApimesBrand('Node 服务器（orcad）')).toBe('Node 服务器（apimes-studiod）')
    expect(applyApimesBrand('~/.apimes-studio-remote/apimes-studiod-1.0.0/x')).toBe(
      '~/.apimes-studio-remote/apimes-studiod-1.0.0/x'
    )
  })

  it('keeps identifiers that are not brand copy', () => {
    expect(applyApimesBrand('/usr/bin/orca and orca-dev serve')).toBe(
      '/usr/bin/orca and orca-dev serve'
    )
    expect(applyApimesBrand('orcad.migration.v1, apimes-studio-sidecar and orca.yaml.bak')).toBe(
      'orcad.migration.v1, apimes-studio-sidecar and apimes-studio.yaml.bak'
    )
    expect(applyApimesBrand('onorca.dev')).toBe('onorca.dev')
    expect(applyApimesBrand('OrcaLinkPreview')).toBe('OrcaLinkPreview')
    expect(applyApimesBrand('Set APIMES_STUDIO_TERMINAL_LIMIT, see ORCA-20')).toBe(
      'Set APIMES_STUDIO_TERMINAL_LIMIT, see ORCA-20'
    )
  })
})

describe('the CLI command in copy', () => {
  it('names APIMes Studio’s command wherever upstream copy runs `orca`', () => {
    expect(applyApimesBrand('Run `orca bot list`')).toBe('Run `apimes bot list`')
    expect(applyApimesBrand('orca-ide serve --pairing-address <address>')).toBe(
      'apimes serve --pairing-address <address>'
    )
    expect(applyApimesBrand('Registered `orca` in PATH; orca --help')).toBe(
      'Registered `apimes` in PATH; apimes --help'
    )
    expect(applyApimesBrand('a && orca orchestration check\n(orca.cmd refuses)')).toBe(
      'a && apimes orchestration check\n(apimes.cmd refuses)'
    )
  })
})

describe('the CLI command in Chinese copy', () => {
  it('names the command after full-width punctuation and before Han words', () => {
    expect(applyApimesBrand('教授智能体此工作区的 orca 模拟器命令')).toBe(
      '教授智能体此工作区的 apimes 模拟器命令'
    )
    expect(applyApimesBrand('请通过命令行重置：orca browser identity set')).toBe(
      '请通过命令行重置：apimes browser identity set'
    )
    expect(applyApimesBrand('移除智能体钩子、orca 命令、orca serve 服务器')).toBe(
      '移除智能体钩子、apimes 命令、apimes serve 服务器'
    )
    expect(applyApimesBrand('apimes status、orca terminal 和编排')).toBe(
      'apimes status、apimes terminal 和编排'
    )
  })

  it('keeps file names and paths', () => {
    expect(applyApimesBrand('包含 orca-plugin.json 的文件夹')).toBe(
      '包含 orca-plugin.json 的文件夹'
    )
    expect(applyApimesBrand('/usr/bin/orca 模拟器')).toBe('/usr/bin/orca 模拟器')
  })

  it("points the share card at APIMes's site", () => {
    expect(applyApimesBrand('github.com/stablyai/orca')).toBe('www.apimes.com')
    expect(applyApimesBrand('See github.com/stablyai/orca.')).toBe('See www.apimes.com.')
  })

  it.each([
    'https://github.com/stablyai/orca-plugins.git',
    'https://github.com/stablyai/orca-community-plugins.git',
    'https://github.com/stablyai/orca.git',
    'https://github.com/stablyai/orca/issues/124'
  ])('leaves the address %s whole', (url) => {
    expect(applyApimesBrand(`Couldn’t load ${url}.`)).toBe(`Couldn’t load ${url}.`)
  })
})

describe('folder names and links in copy', () => {
  it('name APIMes Studio’s own folders and scheme, never Orca’s', () => {
    expect(applyApimesBrand('Paste an orca://pair?code=... link')).toBe(
      'Paste an apimes-studio://pair?code=... link'
    )
  })

  it('names the bundled skills as APIMes Studio ships them', () => {
    expect(applyApimesBrand('Mention /orca-linear')).toBe('Mention /apimes-studio-linear')
    expect(applyApimesBrand('the orca-cli skill')).toBe('the apimes-studio-cli skill')
    expect(applyApimesBrand('orca-plugin.json')).toBe('orca-plugin.json')
  })

  it('names the cloud account as the APIMes account', () => {
    expect(applyApimesBrand('Sign in to Orca')).toBe('Sign in to APIMes')
    expect(applyApimesBrand('Sign in to Orca again to load artifacts.')).toBe(
      'Sign in to APIMes again to load artifacts.'
    )
    expect(applyApimesBrand('Reconnect your Orca account before sharing.')).toBe(
      'Reconnect your APIMes account before sharing.'
    )
    expect(applyApimesBrand('Orca Account')).toBe('APIMes Account')
    expect(applyApimesBrand('Sign in to Orca Cloud to connect Slack.')).toBe(
      'Sign in to APIMes to connect Slack.'
    )
    expect(applyApimesBrand('登录 Orca')).toBe('登录 APIMes')
    expect(applyApimesBrand('请重新登录 Orca 账户后再分享')).toBe('请重新登录 APIMes 账户后再分享')
    expect(applyApimesBrand('使用你的 Orca 帐户上传产物')).toBe('使用你的 APIMes 账户上传产物')
    expect(applyApimesBrand('重新登录 Orca 以加载产物')).toBe('重新登录 APIMes 以加载产物')
    // The app itself keeps its name.
    expect(applyApimesBrand('Open Orca')).toBe('Open APIMes')
  })

  it('shows APIMes share links in examples', () => {
    expect(applyApimesBrand('https://app.orca.dev/skills/share/…')).toBe(
      'https://share.apimes.com/skills/share/…'
    )
    expect(applyApimesBrand('https://app.orca.dev/bots/share/…')).toBe(
      'https://share.apimes.com/bots/share/…'
    )
  })
})

describe('APIMes brand post-processor', () => {
  it('distinguishes a translated command from protocol and package identifiers', () => {
    const { translate } = createOrcaI18n({
      loadCatalog: () => undefined,
      englishResources: {}
    })
    expect(
      translate(
        'settings.uninstall.searchDescription',
        '「{{prefix}}ca」コマンド、orca-plugin.json、/usr/bin/orca',
        { prefix: 'or' }
      )
    ).toBe('「apimes」コマンド、orca-plugin.json、/usr/bin/orca')
    expect(translate('plugin.id', 'orca')).toBe('orca')
  })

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

describe('verbatim text', () => {
  it('leaves what people, bots and catalogs wrote as written, with the copy around it rebranded', () => {
    const { translate } = createOrcaI18n({ loadCatalog: () => undefined, englishResources: {} })
    expect(
      translate('listed', 'Listed by {{catalog}} in Orca', { catalog: verbatim('Orca Plugins') })
    ).toBe('Listed by Orca Plugins in APIMes')
    expect(applyApimesBrand(`Run orca ${verbatim('orca terminal list')} in Orca`)).toBe(
      'Run apimes orca terminal list in APIMes'
    )
    expect(applyApimesAgentBrand(`Item ${verbatim('清理 Orca 残留')} for Orca`)).toBe(
      'Item 清理 Orca 残留 for APIMes Studio'
    )
    expect(applyApimesBrand(verbatim('v0\uFDD2 Orca'))).toBe('v0 Orca')
  })
})

describe('upstream test mode', () => {
  it('leaves upstream copy untouched so upstream suites keep their assertions', () => {
    setApimesUpstreamTestMode(true)
    expect(applyApimesBrand('Open Orca')).toBe('Open Orca')
  })
})
