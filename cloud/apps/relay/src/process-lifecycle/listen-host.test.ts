import { expect, it } from 'vitest'
import { listenHost } from './listen-host.js'

it('keeps the scheduling relay off the network unless told otherwise, and a container on it', () => {
  const at = (host?: string) => ({ APIMES_STUDIO_RELAY_LISTEN_HOST: host })
  expect(listenHost({}, 'combined', false)).toBe('127.0.0.1')
  expect(listenHost(at(''), 'combined', false)).toBe('127.0.0.1')
  expect(listenHost(at('0.0.0.0'), 'combined', false)).toBe('0.0.0.0')
  expect(listenHost({}, 'combined', true)).toBeUndefined()
  expect(listenHost({}, 'cell', false)).toBeUndefined()
  expect(() => listenHost(at('relay.example'), 'combined', false)).toThrow('IP address')
})
