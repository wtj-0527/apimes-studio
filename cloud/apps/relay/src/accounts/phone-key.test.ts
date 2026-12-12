import { describe, expect, it } from 'vitest'
import { appKeyOf } from './phone-key.js'

describe('phone key for merging re-pairings', () => {
  it('prefers the lasting install id, else the app-token subject', async () => {
    const install = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345'
    const withInstall = await appKeyOf(Promise.resolve('attest-key-1'), install)
    expect(withInstall.appAttested).toBe(true)
    // A renewed token (new subject) keeps the same key while the install id stays.
    expect((await appKeyOf(Promise.resolve('attest-key-2'), install)).appKey).toBe(withInstall.appKey)
    // An unattested phone still names itself by its install id.
    expect(await appKeyOf(Promise.resolve(null), install)).toEqual({ appAttested: false, appKey: withInstall.appKey })
    const bySubject = await appKeyOf(Promise.resolve('attest-key-1'), undefined)
    expect(bySubject.appKey).not.toBe(withInstall.appKey)
    // A malformed install id is ignored.
    expect((await appKeyOf(Promise.resolve('attest-key-1'), 'bad id!')).appKey).toBe(bySubject.appKey)
    expect(await appKeyOf(Promise.resolve(null), undefined)).toEqual({ appAttested: false })
  })
})
