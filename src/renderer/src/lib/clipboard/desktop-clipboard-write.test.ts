import { globSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('routes desktop renderer clipboard writes through the preload bridge', () => {
  const cwd = 'src/renderer'
  const files = globSync('**/*.{ts,tsx,js,jsx}', {
    cwd,
    exclude: ['src/web/preload-api/**', '**/*.fixture.*']
  })
  const browserWrite = /\bnavigator\s*\??\.\s*clipboard\s*\??\.\s*write(?:Text)?\b/
  expect(files.filter((file) => browserWrite.test(readFileSync(`${cwd}/${file}`, 'utf8')))).toEqual(
    []
  )
})
