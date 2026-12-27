import { expect, it } from 'vitest'
import { Outbox, type Owner } from '../src/outbox.js'
import { TELEGRAM_PAIRINGS, TelegramPairings } from '../src/telegram.js'

it("gives a bot's token once, only to the computer that asked, and keeps it sealed until then", async () => {
  const db = new Outbox(':memory:')
  const secret = 's'.repeat(32)
  const token = `123456:${'T'.repeat(35)}`
  let up = true
  const pairings = new TelegramPairings(db, {
    managerBot: 'ManagerBot',
    managerToken: '999999:manager',
    secret,
    key: Buffer.alloc(32, 1),
    request: async () => (up ? Response.json({ ok: true, result: token }) : new Response('', { status: 500 }))
  })
  const a: Owner = ['7', 'host']
  const begin = (owner: Owner, botName: string) =>
    pairings.manage(owner, 'POST', TELEGRAM_PAIRINGS, { botName })[1] as {
      pairingId: string
      suggestedUsername: string
      deepLink: string
    }
  const read = (owner: Owner, id: string) =>
    pairings.manage(owner, 'GET', `${TELEGRAM_PAIRINGS}/${id}`, null)
  const created = (username: string, by = secret) =>
    pairings.receive(
      Buffer.from(
        JSON.stringify({
          update_id: 1,
          managed_bot: {
            user: { id: 42, is_bot: false, first_name: 'Ann' },
            bot: { id: 123456, is_bot: true, first_name: 'B', username }
          }
        })
      ),
      by
    )
  const pairing = begin(a, '9 我的 Scout!')
  expect(pairing.suggestedUsername).toMatch(/^[a-z][a-z0-9_]{1,28}bot$/)
  expect(pairing.deepLink).toContain(`https://t.me/newbot/ManagerBot/${pairing.suggestedUsername}?name=`)
  expect((await created(pairing.suggestedUsername, 'x'.repeat(32)))[0]).toBe(401)
  up = false
  expect((await created(pairing.suggestedUsername))[0]).toBe(503)
  up = true
  expect(read(a, pairing.pairingId)[1]).toMatchObject({ status: 'pending' })
  expect((await created(pairing.suggestedUsername.toUpperCase()))[0]).toBe(200)
  const stored = db.db.prepare('SELECT sealed FROM telegram_pairings').get()?.sealed as Uint8Array
  expect(Buffer.from(stored).includes(token)).toBe(false)
  for (const other of [['8', 'host'], ['7', 'other']] as Owner[]) {
    expect(read(other, pairing.pairingId)[0]).toBe(404)
  }
  expect(read(a, pairing.pairingId)[1]).toMatchObject({ status: 'ready', token, ownerUserId: '42' })
  expect(read(a, pairing.pairingId)[0]).toBe(404)
  const late = begin(a, 'Late')
  await created(late.suggestedUsername)
  db.db.exec('UPDATE telegram_pairings SET expires=1')
  expect(read(a, late.pairingId)[1]).toEqual({ status: 'expired' })
  db.close()
})
