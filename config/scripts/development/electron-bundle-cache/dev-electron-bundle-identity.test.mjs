import { expect, it } from 'vitest'
import { createDockTitle, getDevBundlePlistPatches } from './dev-electron-bundle-identity.mjs'

it('keeps branch labels out of the signed macOS dev identity', () => {
  const signed = Object.fromEntries(
    getDevBundlePlistPatches().map(({ key, value }) => [key, value])
  )
  expect(signed.CFBundleName).toBe('APIMes Studio Dev')
  expect(signed.CFBundleDisplayName).toBe(signed.CFBundleName)
  expect(createDockTitle('topic/a', 'workspace')).toBe(`${signed.CFBundleName}: topic/a`)
  expect(createDockTitle('', 'workspace')).toBe(`${signed.CFBundleName}: workspace`)
})
