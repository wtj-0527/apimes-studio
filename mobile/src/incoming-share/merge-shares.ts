import type { Batch, Item, ShareReply, ShareRequest } from './model'

type FileRef = { id: string; key: string; size: number }
type Request = Extract<ShareRequest, { action: 'read' | 'remove' }>
export type ShareFileCall = (
  request:
    | Omit<Extract<Request, { action: 'read' }>, 'worktreeId' | 'sessionId'>
    | Omit<Extract<Request, { action: 'remove' }>, 'worktreeId' | 'sessionId'>
) => Promise<ShareReply>

export async function readShareChunk(
  call: ShareFileCall,
  id: string,
  key: string,
  offset: number,
  size: number
) {
  const { base64 } = await call({ action: 'read', id, key, offset, size })
  if (base64 === undefined) {
    throw new Error('read')
  }
  return base64
}

// The bridge returns canonical base64. Compare bounded chunks, stopping at the first difference.
async function equalBytes(a: FileRef, b: FileRef, call: ShareFileCall, live: () => boolean) {
  try {
    for (let offset = 0; offset < a.size; offset += 96 * 1024) {
      if (!live()) {
        return false
      }
      const size = Math.min(96 * 1024, a.size - offset)
      const read = ({ id, key }: FileRef) => readShareChunk(call, id, key, offset, size)
      const left = await read(a)
      if (left.length !== 4 * Math.ceil(size / 3) || left !== (await read(b))) {
        return false
      }
    }
    return a.size > 0
  } catch {
    return false
  }
}

export async function mergeShares(
  batches: Batch[],
  context: {
    live: () => boolean
    imported: (id: string) => boolean
    present: (key: string) => boolean
    text: () => string
    call: ShareFileCall
    accept: (batch: Batch) => void
  }
) {
  const { live, imported, present, text, call, accept } = context
  const retained = new Map<number, FileRef[]>()
  const ordered = [...batches].sort((a, b) => Number(imported(b.id)) - Number(imported(a.id)))
  for (const batch of ordered) {
    if (!live()) {
      return
    }
    const items: Item[] = []
    const duplicates: string[] = []

    for (const item of batch.items) {
      const { key, size } = item
      if (key && size && !item.error) {
        const file = { id: batch.id, key, size }
        const candidates = retained.get(size) ?? []
        let duplicate = false
        if (!present(key)) {
          for (const other of candidates) {
            if (other.key === key || (other.id !== batch.id && !present(other.key))) {
              continue
            }
            if (
              (await equalBytes(file, other, call, live)) &&
              (other.id === batch.id || present(other.key))
            ) {
              duplicate = true
              break
            }
            if (!live()) {
              return
            }
          }
        }
        if (duplicate) {
          duplicates.push(key)
          continue
        }
        candidates.push(file)
        retained.set(size, candidates)
      }
      items.push(item)
    }
    if (!live()) {
      return
    }
    const seen = new Set<string>()
    const draft = `\n${text()}\n`
    const fresh = (value: string | undefined) => {
      if (!value || imported(batch.id)) {
        return true
      }
      if (seen.has(value) || draft.includes(`\n${value}\n`)) {
        return false
      }
      seen.add(value)
      return true
    }
    const unique = items.filter((item) => item.error || fresh(item.text))
    const note = fresh(batch.note) ? batch.note : undefined
    const empty = !unique.length && !note && (batch.items.length > 0 || !!batch.note)
    if (!empty) {
      accept({ ...batch, items: unique, note })
    }
    try {
      for (const key of duplicates) {
        await call({ action: 'remove', id: batch.id, key })
      }
      if (empty) {
        await call({ action: 'remove', id: batch.id })
      }
    } catch {
      // A later visit can retry cleanup without blocking unrelated arrivals.
      continue
    }
  }
}
