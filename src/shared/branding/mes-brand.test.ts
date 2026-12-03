import { describe, expect, it } from 'vitest'
import { createOrcaI18n } from '../i18n/orca-i18n-instance'
import { applyMesBrand } from './mes-brand'

describe('applyMesBrand', () => {
  it('renames the upstream product in copy', () => {
    expect(applyMesBrand('Open Orca')).toBe('Open Mes')
    expect(applyMesBrand("Orca's bots")).toBe("Mes's bots")
    expect(applyMesBrand('打开 Orca 设置')).toBe('打开 Mes 设置')
  })

  it('keeps identifiers that are not brand copy', () => {
    expect(applyMesBrand('Run `orca bot list`')).toBe('Run `orca bot list`')
    expect(applyMesBrand('orca://open and onorca.dev')).toBe('orca://open and onorca.dev')
    expect(applyMesBrand('OrcaLinkPreview')).toBe('OrcaLinkPreview')
  })
})

describe('Mes brand post-processor', () => {
  it('applies to catalog entries and inline English fallbacks alike', () => {
    const { translate } = createOrcaI18n({
      loadCatalog: () => undefined,
      englishResources: { greeting: 'Welcome to Orca' }
    })
    expect(translate('greeting', 'Welcome to Orca')).toBe('Welcome to Mes')
    expect(translate('missing.key', 'Orca is ready')).toBe('Mes is ready')
    expect(translate('count', '{{n}} Orca bots', { n: 2 })).toBe('2 Mes bots')
  })
})
