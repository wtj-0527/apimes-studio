import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { WebSocket } from 'ws'
import { Shares } from '../src/shares.js'
import type { WakeHub } from '../src/wake.js'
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

it("judges a taken share by each sign-in's own verified email, not by the account", async () => {
  const t = await shared()
  const sockets: WebSocket[] = []
  try {
    const other = { ...guest, id: '23', email: null as string | null }
    const frames: Record<string, string[]> = { ann: [], other: [] }
    for (const [name, session, mid] of [
      ['ann', guest, 2],
      ['other', other, 4]
    ] as const) {
      const headers = { authorization: `Bearer ${await t.sign(session, 'wake', machine(mid))}` }
      const socket = new WebSocket(`ws://127.0.0.1:${t.port}/v1/connector/wake`, { headers })
      sockets.push(socket)
      const opened = new Promise((resolve) => socket.once('message', resolve))
      socket.on('message', (data) => frames[name]!.push(data.toString()))
      await opened
    }
    await t.hello()
    await t.mine()
    await t.call(t.ann, 'POST', '/v1/shares/share-1/accept', device)
    const offer = { v: 1, devicePublicKey: key32(2), sealedOffer: 'sealed' }
    const path = '/v1/connector/bots/bot/shares/share-1/offer'
    const answer = () => t.call(t.host, 'PUT', path, offer)
    await answer()
    await expect.poll(() => frames.ann!.length).toBe(3)
    expect(frames.other).toHaveLength(1)
    let reads = 0
    const tokenOf = () => t.sign(other, 'connector', machine(4), { scope: 'shares', jti: String(reads++) })
    const verbs = { accept: device, decline: { v: 1 }, messages: { v: 1, clientMessageId: 'x', sealed: 'c2VhbA' } }
    for (const [email, status] of [
      [null, 403],
      ['mallory@x.com', 404]
    ] as const) {
      other.email = email
      expect(await t.mine(await tokenOf())).toEqual([])
      for (const [verb, body] of Object.entries(verbs)) {
        const said = await t.call(await tokenOf(), 'POST', `/v1/shares/share-1/${verb}`, body)
        expect(said.status).toBe(status)
      }
    }
    // The host's next hello names the account only, and may come from another of its computers.
    const moved = await t.sign({ ...owner, id: '10' }, 'connector', machine(5))
    const byAccount = helloBody([{ shareId: 'share-1', accountId: '8' }])
    await t.call(moved, 'PUT', '/v1/connector/hello', byAccount)
    expect(await t.mine(await tokenOf())).toEqual([])
    expect(await t.mine()).toHaveLength(1)
    // Verified by now, the socket opened before hears of changes too.
    other.email = 'ann@x.com'
    expect(await t.mine(await tokenOf())).toHaveLength(1)
    const before = frames.other!.length
    await t.call(moved, 'PUT', path, offer)
    await expect.poll(() => frames.other!.length).toBe(before + 1)
  } finally {
    for (const socket of sockets) {
      socket.terminate()
    }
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
    // The same person twice is one share of the bot.
    await t.hello([
      { shareId: 's-a', email: 'a@x.com' },
      { shareId: 's-a2', email: 'a@x.com' }
    ])
    expect(t.db.db.prepare('SELECT id FROM shares').all()).toEqual([{ id: 's-a' }])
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

it('tells a host that was away for days who took the invite, before their accept', async () => {
  const t = await shared()
  try {
    await t.hello()
    await t.mine()
    // The word on who took it expired while the host was away.
    t.db.db.exec('DELETE FROM deliveries')
    expect((await t.call(t.ann, 'POST', '/v1/shares/share-1/accept', device)).status).toBe(202)
    await t.send('m1')
    // As the cloud before left it: an accept with nothing said first.
    t.db.db.exec("DELETE FROM deliveries WHERE json_extract(body,'$.kind')='share_resolved'")
    await t.hello()
    const seen: string[] = []
    for (let i = 0; i < 3; i++) {
      const [got] = await t.poll()
      seen.push(got!.kind)
      await t.done(got!.deliveryId)
    }
    expect(seen).toEqual(['share_resolved', 'share_accept', 'share_send'])
    await t.hello()
    expect(await t.poll()).toEqual([])
  } finally {
    t.close()
  }
})

it("caps one person's devices per share, and frees a revoked one's place", async () => {
  const t = await shared()
  try {
    const two = helloBody(invite)
    const second = { ...two.bots[0]!, id: 'bot2', sharedWith: [{ shareId: 'share-2', email: 'ann@x.com' }] }
    await t.call(t.host, 'PUT', '/v1/connector/hello', { ...two, bots: [...two.bots, second] })
    await t.mine()
    const accept = async (share: number, n: number) => {
      const body = { ...device, devicePublicKey: key32(n) }
      const said = await t.call(t.ann, 'POST', `/v1/shares/share-${share}/accept`, body)
      return said.body.error ?? said.status
    }
    const revoke = async (n: number, bot = 'bot', share = 1) => {
      const path = `/v1/connector/bots/${bot}/shares/share-${share}/devices/${encodeURIComponent(key32(n))}`
      expect((await t.call(t.host, 'DELETE', path)).status).toBe(204)
    }
    // The same five devices on two bots take ten places.
    for (let n = 251; n < 256; n++) {
      expect(await accept(1, n)).toBe(202)
      expect(await accept(2, n)).toBe(202)
    }
    expect(await accept(1, 30)).toBe('share_device_limit')
    expect(await accept(1, 251)).toBe(202)
    // Still asking: its host may be about to let it in.
    await revoke(251)
    expect(await accept(1, 30)).toBe('share_device_limit')
    t.db.db.exec("UPDATE share_keys SET offered=1; UPDATE deliveries SET state='done'")
    await revoke(251)
    expect(await accept(1, 30)).toBe(202)
    expect(await accept(2, 30)).toBe('share_device_limit')
    // Refused by its host, a device keeps no place.
    t.db.db.exec("UPDATE deliveries SET state='done'")
    new Shares(t.db, {} as WakeHub, 5).sweep(Date.now())
    expect(await accept(2, 30)).toBe(202)
  } finally {
    t.close()
  }
})

it('restores a lost email from an account entry, and never changes one it has', async () => {
  const t = await shared()
  try {
    await t.hello()
    await t.mine()
    const entry = { shareId: 'share-1', accountId: '8' }
    const emailNow = () => t.db.db.prepare('SELECT email FROM shares').all()
    const mallory = { ...entry, email: 'mallory@x.com' }
    await t.hello([mallory])
    expect(emailNow()).toEqual([{ email: 'ann@x.com' }])
    const newer = await t.sign({ ...owner, id: '10' }, 'connector', machine(5))
    const move = (listed: object) =>
      t.call(newer, 'PUT', '/v1/connector/hello', helloBody([listed]))
    await move(mallory)
    expect(emailNow()).toEqual([{ email: 'ann@x.com' }])
    // The old computer says it is gone before the new one lists it.
    await t.call(newer, 'PUT', '/v1/connector/hello', helloBody([]))
    await move(entry)
    expect(await t.mine()).toEqual([])
    expect((await move({ ...entry, email: 'Not an email' })).status).toBe(200)
    expect(emailNow()).toEqual([{ email: null }])
    await move({ ...entry, email: 'ann@x.com' })
    expect(await t.mine()).toHaveLength(1)
    const unverified = { ...guest, id: '40', email: null }
    expect(await t.mine(await t.sign(unverified, 'connector', machine(6)))).toEqual([])
  } finally {
    t.close()
  }
})

it("shows a real invite however many others were sent first", async () => {
  const t = await shared()
  try {
    const flood = t.db.db.prepare(
      "INSERT INTO shares(id,account,machine,bot,email,card) VALUES(?,?,'m','b','ann@x.com',?)"
    )
    const card = JSON.stringify({ botName: 'B', ownerName: 'O' })
    for (let owned = 0; owned < 12; owned++) {
      t.db.hello([`9${owned}`, 'm'], helloBody([]) as never)
      for (let n = 0; n < 20; n++) {
        flood.run(`flood-${owned}-${n}`, `9${owned}`, card)
      }
    }
    t.db.db.exec('UPDATE hosts SET sharing=1')
    await t.hello()
    await t.mine()
    const shown: { shareId: string }[] = await t.mine()
    expect(shown).toHaveLength(200)
    expect(shown.map(({ shareId }) => shareId)).toContain('share-1')
    // Its own host can't pass an invite off as accepted.
    const offer = { v: 1, devicePublicKey: key32(9), sealedOffer: 'x' }
    await t.call(t.host, 'PUT', '/v1/connector/bots/bot/shares/share-1/offer', offer)
    expect(t.db.db.prepare("SELECT accepted FROM shares WHERE id='share-1'").get()?.accepted).toBe(0)
  } finally {
    t.close()
  }
})

it('reads an email outside ASCII as not verified', async () => {
  const t = await shared()
  try {
    await t.hello([{ shareId: 'share-1', email: 'kim@x.com' }])
    const look = { ...stranger, id: '30', email: '\u212aim@x.com' }
    expect(await t.mine(await t.sign(look, 'connector', machine(3)))).toEqual([])
  } finally {
    t.close()
  }
})

it('permits a direct route only for a share its own host still has, from the live answer', async () => {
  const t = await shared()
  const permits = async (token = t.host) =>
    (await t.call(token, 'POST', '/v1/shares/permits', { v: 1, shareIds: ['share-1', 'gone'] })).body.shares
  const share = { shareId: 'share-1', direct: true, guestActive: true }
  try {
    await t.hello()
    expect(await permits()).toEqual([])
    await t.mine()
    expect(await permits()).toEqual([share])
    // Neither the teammate nor another of the owner's computers can ask for it.
    expect(await permits(t.ann)).toEqual([])
    const other = await t.sign({ ...owner, id: '10' }, 'connector', machine(5))
    expect(await permits(other)).toEqual([])
    t.state.direct = false
    expect(await permits()).toEqual([{ ...share, direct: false }])
    t.state.direct = true
    t.state.disabled = ['8']
    expect(await permits()).toEqual([{ ...share, direct: false, guestActive: false }])
    t.state.disabled = []
    await t.call(t.ann, 'POST', '/v1/shares/share-1/decline', { v: 1 })
    expect(await permits()).toEqual([{ ...share, direct: false }])
    t.state.up = false
    const down = await t.call(t.host, 'POST', '/v1/shares/permits', { v: 1, shareIds: ['share-1'] })
    expect(down.status).toBe(503)
  } finally {
    t.close()
  }
})
