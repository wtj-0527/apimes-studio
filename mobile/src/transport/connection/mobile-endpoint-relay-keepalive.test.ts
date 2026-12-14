import { expect, it } from 'vitest'
import { relayKeepAliveEnabled } from './mobile-endpoint-relay-keepalive'
it('preserves preference', () => { expect(relayKeepAliveEnabled(true)).toBe(true) })
