import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it.each(['src/renderer', 'mobile'])(
  'uses consistent Chinese release notes terminology in %s',
  (root) => {
    for (const [locale, term] of [
      ['zh', '发版日志'],
      ['zh-Hant', '發版日誌']
    ]) {
      const catalog = JSON.parse(readFileSync(`${root}/src/i18n/locales/${locale}.json`, 'utf8'))
      expect(catalog.bots.templates['release-notes'].name).toBe(term)
      expect(JSON.stringify(catalog)).not.toMatch(/[发發]行(?:[说說]明|日[志誌])/)
    }
  }
)
