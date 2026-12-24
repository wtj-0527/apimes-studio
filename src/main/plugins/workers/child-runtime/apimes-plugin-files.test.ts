// apimes-rename: keep plugin CLI protocol
import { constants } from 'node:fs'
import { join, resolve } from 'node:path'
import { expect, it } from 'vitest'
import { pluginReadResolver } from './apimes-plugin-files'

it('only redirects read-only requests within the approved trees', () => {
  const home = resolve('home')
  const profile = join(home, 'profile')
  const bots = join(profile, 'bots')
  const target = join(home, '.orca', 'bots', 'bot', 'avatar.png')
  const metadata = join(profile, 'orca-runtime.json')
  const map = pluginReadResolver(home, profile, bots, join(profile, 'cli'))
  function file(method: string, path: string, options?: unknown) {
    const args = [path, options]
    map(method, args)
    return args[0]
  }
  expect(file('readFile', metadata)).toBe(join(profile, 'apimes-studio-runtime.json'))
  expect(file('open', target, 'r')).toBe(join(bots, 'bot', 'avatar.png'))
  expect(file('open', target, 'r+')).toBe(target)
  expect(file('open', target, constants.O_RDONLY | constants.O_TRUNC)).toBe(target)
  expect(file('readFile', metadata, { flag: 'w' })).toBe(metadata)
  expect(file('createReadStream', target, { flags: 'a+' })).toBe(target)
  expect(file('access', target, constants.W_OK)).toBe(target)
  for (const other of [
    `${target}/../../outside`,
    join(home, '.orca', 'bots2', 'bot.json'),
    join(profile, 'other', 'orca-runtime.json')
  ]) {
    expect(file('stat', other)).toBe(other)
  }
})
