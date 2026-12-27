import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { accounts, helloBody, key32, machine, type Session } from './accounts.js'

const owner: Session = { id: '1', user: '7', kind: 'desktop', email: 'owner@x.com' }
const guest: Session = { id: '2', user: '8', kind: 'desktop', email: 'ann@x.com' }
const stranger: Session = { id: '3', user: '9', kind: 'desktop', email: 'bob@x.com' }
const invite = [{ shareId: 'share-1', email: 'ann@x.com' }]
const device = { v: 1, devicePublicKey: key32(2), sealKey: key32(3) }

async function shared() {
  const t = await accounts()
  const host = await t.sign(owner, 'connector', machine(1))
  const ann = await t.sign(guest, 'connector', machine(2), { scope: 'shares' })
  let helloRev = 0
  const hello = async (sharedWith: object[] = invite) => {
    const said = await t.call(host, 'PUT', '/v1/connector/hello', helloBody(sharedWith))
    helloRev = said.body.helloRev
    return said
  }
  const poll = async () => {
    const got = await t.call(host, 'POST', '/v1/connector/poll', { v: 1, helloRev, holdMs: 0 })
    return got.body.deliveries as { kind: string; deliveryId: string; [key: string]: unknown }[]
  }
  const done = (deliveryId: string, outcome = 'accepted') =>
    t.call(host, 'POST', '/v1/connector/acks', {
      v: 1,
      helloRev,
      acks: [{ deliveryId, step: 'done', result: { outcome } }]
    })
  const mine = async (token = ann) => (await t.call(token, 'GET', '/v1/shares/mine')).body.shares
  const send = (clientMessageId: string, token = ann) =>
    t.call(token, 'POST', '/v1/shares/share-1/messages', { v: 1, clientMessageId, sealed: 'c2VhbA' })
  return { ...t, host, ann, hello, poll, done, mine, send }
}

it('shows an invite only to its verified email, and lets no one else in', async () => {
  const t = await shared()
  try {
    expect((await t.hello()).body.features).toContain('bots.shares')
    const unverified = { ...guest, id: '20', email: null as string | null }
    const waiting = await t.sign(unverified, 'connector', machine(2), { scope: 'shares' })
    expect(await t.mine(waiting)).toEqual([])
    expect(await t.call(waiting, 'POST', '/v1/shares/share-1/accept', device)).toMatchObject({
      status: 403,
      body: { error: 'email_not_verified' }
    })
    const bob = await t.sign(stranger, 'connector', machine(3))
    expect(await t.mine(bob)).toEqual([])
    unverified.email = 'Ann@X.com'
    expect(await t.mine(waiting)).toMatchObject([{ shareId: 'share-1', state: 'needs-accept' }])
    for (const verb of ['accept', 'decline', 'messages']) {
      const body = { ...device, clientMessageId: 'm', sealed: 'x' }
      expect((await t.call(bob, 'POST', `/v1/shares/share-1/${verb}`, body)).status).toBe(404)
    }
    const offer = { v: 1, devicePublicKey: key32(2), sealedOffer: 'x' }
    const path = '/v1/connector/bots/bot/shares/share-1/offer'
    expect((await t.call(bob, 'PUT', path, offer)).status).toBe(404)
  } finally {
    t.close()
  }
})

it("keeps a guest's token to shares, and each token to its own use", async () => {
  const t = await shared()
  try {
    const hello = (token: string) => t.call(token, 'PUT', '/v1/connector/hello', helloBody([]))
    expect((await hello(t.ann)).status).toBe(403)
    const poll = await t.call(t.ann, 'POST', '/v1/connector/poll', { v: 1, helloRev: 1 })
    expect(poll.status).toBe(403)
    const noSession = await t.sign(guest, 'connector', machine(2), { scope: 'shares', sid: undefined })
    expect((await t.call(noSession, 'GET', '/v1/shares/mine')).status).toBe(401)
    const wake = await t.sign(guest, 'wake', machine(2))
    const pass = t.signIn({ ...guest, id: '21', kind: 'phone' }, 'phone-pass')
    const phone = t.signIn({ ...guest, id: '22', kind: 'phone' })
    for (const token of [wake, pass, phone]) {
      expect((await t.call(token, 'GET', '/v1/shares/mine')).status).toBe(401)
      expect((await hello(token)).status).toBe(401)
    }
    expect((await t.call(wake, 'GET', '/v1/computers')).status).toBe(401)
    expect((await t.call(t.ann, 'GET', '/v1/computers')).status).toBe(401)
    // The service that knows who they are is down: refused, not let through.
    t.state.up = false
    const fresh = await t.sign(guest, 'connector', machine(2), { jti: 'x' })
    expect((await t.call(fresh, 'GET', '/v1/shares/mine')).status).toBe(503)
  } finally {
    t.close()
  }
})

it('hands the host one share delivery at a time, in order, held until it is back', async () => {
  const t = await shared()
  try {
    await t.hello()
    await t.mine()
    expect((await t.call(t.ann, 'POST', '/v1/shares/share-1/accept', device)).status).toBe(202)
    expect((await t.call(t.ann, 'POST', '/v1/shares/share-1/accept', device)).status).toBe(202)
    expect((await t.send('m1')).body).toEqual({ status: 'held' })
    expect((await t.send('m1')).body).toEqual({ status: 'duplicate' })
    await t.send('m2')
    const seen: unknown[] = []
    for (let i = 0; i < 4; i++) {
      const got = await t.poll()
      expect(got).toHaveLength(1)
      expect(await t.poll()).toEqual([])
      seen.push(got[0]!.kind, got[0]!.clientMessageId)
      if (got[0]!.kind === 'share_accept') {
        const offer = { v: 1, devicePublicKey: key32(2), sealedOffer: 'sealed' }
        const put = await t.call(t.host, 'PUT', '/v1/connector/bots/bot/shares/share-1/offer', offer)
        expect(put).toMatchObject({ status: 204, body: undefined })
      }
      await t.done(got[0]!.deliveryId, got[0]!.clientMessageId === 'm2' ? 'unsupported' : 'accepted')
    }
    expect(seen).toEqual([
      'share_resolved',
      undefined,
      'share_accept',
      undefined,
      'share_send',
      'm1',
      'share_send',
      'm2'
    ])
    const [share] = await t.mine()
    expect(share).toMatchObject({ state: 'ready', offers: [{ sealedOffer: 'sealed' }] })
    expect(share.held).toContainEqual({ clientMessageId: 'm1', state: 'delivered' })
    expect(share.held).toContainEqual({ clientMessageId: 'm2', state: 'not_sent' })
    expect(JSON.stringify(t.db.db.prepare('SELECT body FROM deliveries').all())).not.toContain('c2VhbA')
  } finally {
    t.close()
  }
})

it("ends a removed or declined share at once, with its phone's credential and what waits", async () => {
  const t = await shared()
  try {
    await t.hello()
    await t.mine()
    const credential = 'phone-credential'
    const credentialHash = createHash('sha256').update(credential).digest('base64url')
    const devices = '/v1/connector/bots/bot/shares/share-1/devices/d1'
    expect((await t.call(t.host, 'PUT', devices, { v: 1, credentialHash })).status).toBe(204)
    expect((await t.send('p1', credential)).body).toEqual({ status: 'held' })
    expect((await t.call('other', 'GET', '/v1/shares/share-1/messages')).status).toBe(404)
    expect((await t.call(credential, 'GET', '/v1/shares/share-2/messages')).status).toBe(404)
    expect((await t.call(credential, 'GET', '/v1/shares/mine')).status).toBe(401)
    await t.hello([])
    expect(await t.mine()).toEqual([])
    expect((await t.call(credential, 'GET', '/v1/shares/share-1/messages')).status).toBe(404)
    expect(await t.poll()).toEqual([])
    await t.hello([{ shareId: 'share-2', email: 'ann@x.com' }])
    await t.mine()
    const decline = '/v1/shares/share-2/decline'
    expect((await t.call(t.ann, 'POST', decline, { v: 1 })).body).toEqual({ status: 'declined' })
    expect((await t.call(t.ann, 'POST', decline, { v: 1 })).status).toBe(200)
    expect(await t.mine()).toEqual([])
    await t.hello([{ shareId: 'share-2', accountId: '8' }])
    expect(await t.mine()).toEqual([])
    const [resolved] = await t.poll()
    expect(resolved?.kind).toBe('share_resolved')
    await t.done(resolved!.deliveryId)
    expect(await t.poll()).toMatchObject([{ kind: 'share_declined', accountId: '8' }])
  } finally {
    t.close()
  }
})

it('takes no more people than a bot may have, nor a share id another account holds', async () => {
  const t = await shared()
  try {
    const people = ['a', 'b', 'c'].map((n) => ({ shareId: `s-${n}`, email: `${n}@x.com` }))
    await t.hello(people)
    const rival = await t.sign(stranger, 'connector', machine(3))
    const steal = [{ shareId: 's-a', email: 'a@x.com' }]
    await t.call(rival, 'PUT', '/v1/connector/hello', helloBody(steal))
    expect(t.db.db.prepare('SELECT id,account FROM shares ORDER BY id').all()).toEqual([
      { id: 's-a', account: '7' },
      { id: 's-b', account: '7' }
    ])
  } finally {
    t.close()
  }
})
