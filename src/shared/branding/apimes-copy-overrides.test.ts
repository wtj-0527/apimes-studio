import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOrcaI18n } from '../i18n/orca-i18n-instance'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import {
  APIMES_COPY_OVERRIDE_LOCALES,
  APIMES_COPY_OVERRIDES,
  apimesCopyOverride
} from './apimes-copy-overrides'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

const LOCALES_DIR = join(__dirname, '../../renderer/src/i18n/locales')

type Catalog = { readonly [key: string]: string | Catalog }

function isCatalog(value: unknown): value is Catalog {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readCatalog(locale: string): Catalog {
  const value: unknown = JSON.parse(readFileSync(join(LOCALES_DIR, `${locale}.json`), 'utf8'))
  if (!isCatalog(value)) {
    throw new Error(`${locale}.json is not a catalog`)
  }
  return value
}

function lookup(catalog: Catalog, key: string): string | Catalog | undefined {
  let node: string | Catalog | undefined = catalog
  for (const part of key.split('.')) {
    if (node === undefined || typeof node === 'string') {
      return undefined
    }
    node = node[part]
  }
  return node
}

describe('apimes copy overrides', () => {
  it('override keys upstream still ships, so an upstream rename cannot silently bring Tailscale back', () => {
    const zh = readCatalog('zh')
    for (const key of Object.keys(APIMES_COPY_OVERRIDES)) {
      expect(typeof lookup(zh, key), key).toBe('string')
    }
  })

  it('translates every override into every UI locale without suggesting Tailscale', () => {
    for (const [key, copy] of Object.entries(APIMES_COPY_OVERRIDES)) {
      for (const locale of APIMES_COPY_OVERRIDE_LOCALES) {
        expect(copy[locale], `${key} ${locale}`).toBeTruthy()
        expect(copy[locale], `${key} ${locale}`).not.toMatch(/tailscale|tailnet|orca/i)
      }
    }
  })

  it('leaves no Tailscale suggestion in the fork’s own relay plan copy', () => {
    for (const locale of ['en', 'zh']) {
      const catalog = readCatalog(locale)
      expect(JSON.stringify(lookup(catalog, 'apimes.relayPlan'))).not.toMatch(/tailscale/i)
    }
  })

  it('falls back to English for languages without their own copy, and stays off upstream', () => {
    const key = 'auto.components.settings.MobilePairingConnectionOptions.localDescription'
    expect(apimesCopyOverride(key, 'pseudo')).toBe(APIMES_COPY_OVERRIDES[key].en)
    expect(apimesCopyOverride('auto.components.settings.serverList.tailscaleTip', 'zh')).toBeNull()
    setApimesUpstreamTestMode(true)
    expect(apimesCopyOverride(key, 'zh')).toBeNull()
  })

  it('replaces the translated string through i18next', async () => {
    const key = 'auto.components.settings.MobilePairingConnectionOptions.localDescription'
    const zh = {
      auto: {
        components: {
          settings: {
            MobilePairingConnectionOptions: {
              localDescription: '手机必须连接此 Wi‑Fi 或通过 Tailscale，无需账号'
            }
          }
        }
      }
    }
    const { i18n, translate } = createOrcaI18n({
      loadCatalog: (language) => (language === 'zh' ? Promise.resolve(zh) : undefined),
      englishResources: {}
    })
    expect(
      translate(
        key,
        'Phone must be on this Wi‑Fi or connected through Tailscale. No account needed.'
      )
    ).toBe('Phone must be on the same Wi‑Fi as this computer. No account needed.')
    await i18n.changeLanguage('zh')
    expect(translate(key, 'fallback')).toBe('手机必须和这台电脑连接同一 Wi‑Fi，无需账号')
  })
})
