import { randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import type { Reply } from './github-auth.js'
import type { Outbox, Owner } from './outbox.js'
import { open, seal } from './webhook-security.js'

export const TELEGRAM_ROOT = '/v1/telegram'
export const TELEGRAM_PAIRINGS = `${TELEGRAM_ROOT}/pairings`
export const TELEGRAM_WEBHOOK = `${TELEGRAM_ROOT}/webhook`
const PAIRING_MS = 600000
const MAX_PAIRINGS = 5

export type TelegramConfig = {
  /** The managing bot's username, without its @, and its token. */
  managerBot: string
  managerToken: string
  /** What Telegram sends back on each update (setWebhook's secret_token). */
  secret: string
  key: Buffer
  request?: typeof fetch
}

const start = z.object({ botName: z.string().max(200) })
const id = z.number().int().positive()
const update = z.object({
  managed_bot: z
    .object({
      user: z.object({
        id,
        first_name: z.string().optional(),
        last_name: z.string().optional(),
        username: z.string().optional()
      }),
      bot: z.object({ id, username: z.string().optional() })
    })
    .optional()
})
const tokenAnswer = z.object({
  ok: z.literal(true),
  result: z.string().regex(/^\d{5,15}:[A-Za-z0-9_-]{30,80}$/)
})

function usernameFor(botName: string, pairingId: string) {
  const slug = botName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .slice(0, 14)
    .replace(/^[_0-9]+|_+$/g, '')
  return `${slug || 'apimes'}_${pairingId}_bot`
}

/** Telegram's Managed Bots: a scan makes the bot, and its token goes once to the computer that asked. */
export class TelegramPairings {
  constructor(
    private readonly outbox: Outbox,
    private readonly config: TelegramConfig
  ) {
    if (config.key.length !== 32 || config.secret.length < 32) {
      throw new Error('Invalid Telegram configuration')
    }
  }
  private get db() {
    return this.outbox.db
  }
  sweep(now: number) {
    this.db.prepare('DELETE FROM telegram_pairings WHERE expires<=?').run(now)
  }
  manage(owner: Owner, method: string, path: string, input: unknown): Reply {
    const now = Date.now()
    if (method === 'POST' && path === TELEGRAM_PAIRINGS) {
      const botName = start.parse(input).botName.trim() || 'Bot'
      const pairingId = randomBytes(5).toString('hex')
      const suggestedUsername = usernameFor(botName, pairingId)
      const expiresAt = now + PAIRING_MS
      this.db
        .prepare(
          'DELETE FROM telegram_pairings WHERE id IN (SELECT id FROM telegram_pairings WHERE account=? ORDER BY expires DESC LIMIT -1 OFFSET ?)'
        )
        .run(owner[0], MAX_PAIRINGS - 1)
      this.db
        .prepare('INSERT INTO telegram_pairings VALUES(?,?,?,?,?,NULL)')
        .run(pairingId, ...owner, suggestedUsername, expiresAt)
      const name = encodeURIComponent(botName.slice(0, 64))
      return [
        200,
        {
          pairingId,
          suggestedUsername,
          deepLink: `https://t.me/newbot/${this.config.managerBot}/${suggestedUsername}?name=${name}`,
          expiresAt
        }
      ]
    }
    const pairingId = /^\/v1\/telegram\/pairings\/([0-9a-f]{10})$/.exec(path)?.[1]
    if (method !== 'GET' || !pairingId) {
      return [404]
    }
    const row = this.db
      .prepare('SELECT expires,sealed FROM telegram_pairings WHERE id=? AND account=? AND machine=?')
      .get(pairingId, ...owner)
    if (!row) {
      return [404, { status: 'expired' }]
    }
    const waiting = Number(row.expires) > now
    if (waiting && !row.sealed) {
      return [200, { status: 'pending', expiresAt: row.expires }]
    }
    this.db.prepare('DELETE FROM telegram_pairings WHERE id=?').run(pairingId)
    return waiting
      ? [200, JSON.parse(open(this.config.key, pairingId, row.sealed as Uint8Array))]
      : [200, { status: 'expired' }]
  }
  /** One update to the managing bot; anything but 200 has Telegram send it again. */
  async receive(raw: Buffer, secret: unknown): Promise<Reply> {
    const given = Buffer.from(typeof secret === 'string' ? secret : '')
    const wanted = Buffer.from(this.config.secret)
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
      return [401]
    }
    const made = update.parse(JSON.parse(raw.toString())).managed_bot
    if (!made?.bot.username) {
      return [200]
    }
    const row = this.db
      .prepare(
        'SELECT id FROM telegram_pairings WHERE username=? AND expires>? AND sealed IS NULL'
      )
      .get(made.bot.username.toLowerCase(), Date.now())
    if (!row) {
      return [200]
    }
    const pairingId = String(row.id)
    const token = await this.botToken(made.bot.id)
    if (!token) {
      this.outbox.metrics?.inc('telegram_token_failed_total')
      return [503]
    }
    const { user } = made
    const ownerName = [user.first_name, user.last_name].filter(Boolean).join(' ')
    const handoff = {
      status: 'ready',
      token,
      botUsername: made.bot.username,
      ownerUserId: String(user.id),
      ...(ownerName ? { ownerName } : {}),
      ...(user.username ? { ownerUsername: user.username } : {})
    }
    this.db
      .prepare('UPDATE telegram_pairings SET sealed=? WHERE id=? AND sealed IS NULL')
      .run(seal(this.config.key, pairingId, JSON.stringify(handoff)), pairingId)
    return [200]
  }
  // The address holds the managing bot's token, so no error from here is ever passed on or logged.
  private async botToken(botId: number): Promise<string | null> {
    try {
      const response = await (this.config.request ?? fetch)(
        `https://api.telegram.org/bot${this.config.managerToken}/getManagedBotToken`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ user_id: botId }),
          redirect: 'error',
          signal: AbortSignal.timeout(8000)
        }
      )
      return tokenAnswer.safeParse(await response.json()).data?.result ?? null
    } catch {
      return null
    }
  }
}
