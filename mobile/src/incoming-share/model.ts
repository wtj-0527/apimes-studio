import * as z from 'zod'
import {
  CHAT_UPLOAD_LIMITS,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT,
  AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
} from '../../../src/shared/agent-session/agent-session-attachments'
import { MOBILE_PICKED_FILE_MAX_BYTES } from '../platform/media-picking/media-picker-contract'

export const targetSchema = z.object({
  hostId: z.string().min(1),
  computer: z.string(),
  worktreeId: z.string().min(1),
  executionHost: z.string().optional(),
  sessionId: z.string().min(1),
  title: z.string(),
  repo: z.string().optional(),
  workspaceName: z.string().optional(),
  agentType: z.string().optional(),
  workerOf: z.string().optional(),
  used: z.number()
})
export type Target = z.infer<typeof targetSchema>
const itemSchema = z.object({
  transferred: z.number().optional(),
  name: z.string().optional(),
  mime: z.string().optional(),
  text: z.string().optional(),
  key: z.uuid().optional(),
  size: z.number().int().nonnegative().optional(),
  error: z.enum(['size', 'type', 'read', 'count', 'images', 'text', 'total', 'space']).optional()
})
export type Item = z.infer<typeof itemSchema>
export const batchSchema = z.object({
  id: z.uuid(),
  created: z.number(),
  items: z.array(itemSchema),
  note: z.string().optional(),
  target: targetSchema.optional(),
  attempts: z
    .record(z.string().length(64), z.object({ created: z.number().int(), agent: z.string() }))
    .optional(),
  intent: z
    .object({
      key: z.string().length(64),
      hostId: z.string(),
      project: z.string().optional(),
      initialHome: z.boolean().optional(),
      resolved: targetSchema.optional()
    })
    .optional(),
  presentation: z.enum(['new', 'shown', 'choosing']).optional(),
  reselect: z.boolean().optional(),
  opened: z.boolean().optional()
})
export type Batch = z.infer<typeof batchSchema>
const destination = targetSchema.pick({ worktreeId: true, sessionId: true, executionHost: true })
export const shareVerb = {
  params: z.discriminatedUnion('action', [
    destination.extend({ action: z.literal('pick') }),
    destination.extend({
      action: z.literal('progress'),
      id: z.uuid(),
      key: z.uuid(),
      bytes: z.number().int().nonnegative()
    }),
    destination.extend({ action: z.literal('visit'), title: z.string().max(512) }),
    destination.extend({
      action: z.literal('read'),
      id: z.uuid(),
      key: z.uuid(),
      offset: z.number().int().nonnegative(),
      size: z
        .number()
        .int()
        .min(1)
        .max(384 * 1024)
    }),
    destination.extend({ action: z.literal('remove'), id: z.uuid(), key: z.uuid().optional() }),
    destination.extend({ action: z.literal('opened'), id: z.uuid() }),
    destination.extend({ action: z.literal('closed') })
  ]),
  result: z.object({ base64: z.string().optional(), batches: z.array(batchSchema).optional() })
}
export type ShareRequest = z.infer<typeof shareVerb.params>
export type ShareReply = z.infer<typeof shareVerb.result>
export function sameChat(
  a: Target,
  b: Pick<Target, 'hostId' | 'worktreeId' | 'sessionId' | 'executionHost'>
) {
  return (
    a.hostId === b.hostId &&
    a.worktreeId === b.worktreeId &&
    a.sessionId === b.sessionId &&
    a.executionHost === b.executionHost
  )
}
export function retainedBatch(batch: Batch, hosts: ReadonlySet<string>, now: number): Batch | null {
  if (batch.intent && !hosts.has(batch.intent.hostId)) {
    return {
      ...batch,
      created: now,
      intent: undefined,
      reselect: true,
      target: undefined,
      opened: false,
      presentation: 'choosing'
    }
  }
  if (batch.target) {
    return hosts.has(batch.target.hostId)
      ? batch
      : {
          ...batch,
          created: now,
          target: undefined,
          reselect: true,
          opened: false,
          presentation: 'choosing'
        }
  }
  // A share the app has not shown yet has only been promised as saved, so it waits as long as a choice.
  if ((batch.intent || batch.presentation === 'new') && now - batch.created < 7 * 86400000) {
    return batch
  }
  return !batch.presentation || now - batch.created >= 86400000 ? null : batch
}
const images = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i
function rejectItem(item: Item, error: NonNullable<Item['error']>): Item {
  return { ...item, error }
}
export function validateItems(items: Item[], imageCount = 0, imageBytes = 0): Item[] {
  let total = 0
  return items.map((item, index) => {
    const { name = '', size, key, text, mime = '' } = item
    if (index >= CHAT_UPLOAD_LIMITS.items) {
      return rejectItem(item, 'count')
    }
    if (item.error) {
      return item
    }
    if (text !== undefined) {
      return !text.trim()
        ? rejectItem(item, 'read')
        : new TextEncoder().encode(text).length > 65536
          ? rejectItem(item, 'text')
          : item
    }
    if (!key || size === undefined) {
      return rejectItem(item, 'read')
    }
    if (size > CHAT_UPLOAD_LIMITS.fileBytes) {
      return rejectItem(item, 'size')
    }
    if (total + size > CHAT_UPLOAD_LIMITS.batchBytes) {
      return rejectItem(item, 'total')
    }
    if (
      !name.trim() ||
      name === '.' ||
      name === '..' ||
      /[\\/\0]/.test(name) ||
      /^(inode\/directory|vnd\.android\.document\/directory)$/i.test(mime)
    ) {
      return rejectItem(item, 'type')
    }
    if (images.test(name) || mime.startsWith('image/')) {
      if (size > MOBILE_PICKED_FILE_MAX_BYTES) {
        return rejectItem(item, 'images')
      }
      if (
        imageCount >= AGENT_SESSION_MESSAGE_IMAGE_MAX_COUNT ||
        imageBytes + size > AGENT_SESSION_MESSAGE_IMAGE_MAX_TOTAL_BYTES
      ) {
        return rejectItem(item, 'images')
      }
      total += size
      imageCount++
      imageBytes += size
      return {
        ...item,
        mime: mime.startsWith('image/') ? mime : `image/${name.split('.').pop()?.toLowerCase()}`
      }
    }
    total += size
    return item
  })
}
export function decodePublishedBatch(id: string, raw: string | null): Batch | null {
  if (!raw) {
    return null
  }
  try {
    const parsed = batchSchema.safeParse(JSON.parse(raw))
    if (!parsed.success || parsed.data.id !== id) {
      return null
    }
    return { ...parsed.data, items: validateItems(parsed.data.items) }
  } catch {
    return null
  }
}
export function appendBatch(text: string, applied: readonly string[], batch: Batch) {
  if (applied.includes(batch.id)) {
    return { text, applied }
  }
  return {
    text: [text, ...batch.items.filter((i) => !i.error).map((i) => i.text), batch.note]
      .filter(Boolean)
      .join('\n'),
    applied: [...applied, batch.id]
  }
}

export function incomingDraft(
  text: string,
  imported: readonly string[],
  batch: Batch,
  items: Item[]
) {
  const usable = items.filter((item) => !item.error)
  const files = items.filter((item) => item.key && item.name && item.size !== undefined)
  if (!files.length && !usable.some((item) => item.text?.trim()) && !batch.note?.trim()) {
    return null
  }
  return { ...appendBatch(text, imported, { ...batch, items: usable }), files }
}

export function needsNewerSharePage(version: string | undefined, items: readonly Item[]) {
  // Only this verified page revision has a known mismatch with the phone's file policy.
  return (
    version === '0.0.5-nightly.331' &&
    items.some(
      (item) =>
        item.key &&
        !item.error &&
        !item.mime?.startsWith('image/') &&
        !/\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?|pdf|docx?|pptx?|xlsx?|od[tsp]|txt|md|csv|tsv|json|xml|ya?ml|rtf|zip|rar|7z|tar|gz|tgz|bz2|xz)$/i.test(
          item.name ?? ''
        )
    )
  )
}
