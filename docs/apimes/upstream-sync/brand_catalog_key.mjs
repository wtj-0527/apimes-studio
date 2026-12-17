import { readFileSync } from 'node:fs'
const english = JSON.parse(
  readFileSync(new URL('../../../src/renderer/src/i18n/locales/en.json', import.meta.url), 'utf8')
)
export function registeredFallback(key, fallback) {
  let value = english
  for (const part of key.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) {
      return false
    }
    value = value[part]
  }
  return value === fallback
}
