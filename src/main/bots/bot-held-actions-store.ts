// Connector writes held for their owner's approval (bot-held-actions.ts), in one file beside the
// profile: the exact request each approval sends, and what became of it, kept 30 days once settled.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { writeFileDurable } from '../filesystem/durable-file-write'
import { ConnectorActionArgs } from '../../shared/connector-action-contract'
import { lazyZodSchema } from '../../shared/schema/lazy-zod-schema'
import { isDefinitiveAbsence } from '../../shared/errors/definitive-filesystem-absence'

const KEEP_SETTLED_MS = 30 * 86400000

export const HELD_ACTION_STATES = [
  'held',
  'sending',
  'sent',
  'rejected',
  'revise',
  'replaced',
  'expired'
] as const

const HeldActionSchema = lazyZodSchema(() =>
  z.object({
    id: z.string().min(1),
    botId: z.string().min(1),
    chatId: z.string().min(1),
    itemUid: z.string().min(1),
    /** The ask the owner answers; a newer ask on the item (a retry, a stale draft) replaces it. */
    questionEventId: z.number().int(),
    verb: z.enum(['post', 'set']),
    /** The issue as the cloud named it on read. */
    ref: z.string().min(1),
    args: ConnectorActionArgs,
    /** Of verb, ref and args: what the owner approved is what goes. */
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    /** The same without the postId: a draft submitted again is the same draft. */
    contentSha256: z.string().regex(/^[a-f0-9]{64}$/),
    issueUrl: z.string(),
    /** The newest message on the issue when it was drafted; a person's newer one makes it stale. */
    latestAt: z.number(),
    createdAt: z.number(),
    expiresAt: z.number(),
    state: z.enum(HELD_ACTION_STATES),
    /** Asked again after it went stale: approving it then sends without looking again. */
    stale: z.literal(true).optional(),
    settledAt: z.number().optional(),
    url: z.string().optional()
  })
)
export type HeldAction = z.infer<typeof HeldActionSchema>

const FileSchema = lazyZodSchema(() =>
  z.object({ v: z.literal(1), actions: z.array(HeldActionSchema) })
)

export function heldActionsFile(userDataPath: string): string {
  return join(userDataPath, 'bot-held-actions.json')
}

export class BotHeldActionsStore {
  private actions: HeldAction[] | null = null
  // One write at a time, each on the one before, so no change is lost to another's stale copy.
  private writing: Promise<unknown> = Promise.resolve()
  constructor(private readonly file: string) {}

  async list(): Promise<readonly HeldAction[]> {
    await this.writing
    return this.load()
  }

  private async load(): Promise<HeldAction[]> {
    if (!this.actions) {
      const raw = await readFile(this.file, 'utf8').catch((error: unknown) => {
        if (isDefinitiveAbsence(error)) {
          return null
        }
        throw error
      })
      // A file that doesn't read is never silently emptied: its holds would be lost with it.
      this.actions = raw === null ? [] : FileSchema.parse(JSON.parse(raw)).actions
    }
    return this.actions
  }

  /** Applies `change` to a copy and keeps it only once it is on disk. */
  update(change: (actions: HeldAction[]) => void, now = Date.now()): Promise<void> {
    const write = this.writing.then(async () => {
      const next = (await this.load()).map((action) => ({ ...action }))
      change(next)
      const kept = next.filter(
        (action) => action.settledAt === undefined || action.settledAt > now - KEEP_SETTLED_MS
      )
      await writeFileDurable(
        `${this.file}.${randomUUID()}.tmp`,
        this.file,
        JSON.stringify({ v: 1, actions: kept }),
        0o600
      )
      this.actions = kept
    })
    this.writing = write.catch(() => undefined)
    return write
  }

  /** Changes one action's fields, when it is still kept. */
  patch(id: string, fields: Partial<HeldAction>, now = Date.now()): Promise<void> {
    return this.update((all) => {
      const action = all.find((entry) => entry.id === id)
      if (action) {
        Object.assign(action, fields)
      }
    }, now)
  }
}
