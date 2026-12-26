import { parseBotAvatar } from '../../../src/shared/bot-avatar'
import { selectionKey, isWorker } from './share-directory'
import type { ShareTarget } from './share-targets'
import type { ShareHost } from './share-status'
const label = (text?: string) => text?.replace(/(?:[A-Za-z]:)?[/\\][^\s]+/g, '…').slice(0, 128)
function encodeRow(row: ShareTarget) {
  const avatar = parseBotAvatar(row.bot?.avatar ?? null)
  return {
    key: selectionKey(row),
    project: row.projectKey,
    title: label(row.title),
    bot: label(row.bot?.name),
    repo: label(row.repo),
    workspace: label(row.workspaceName),
    home: !!row.home,
    fresh: !!row.fresh,
    closed: !!row.closed,
    worker: isWorker(row),
    disabled: !!row.unavailable,
    mascot: avatar?.kind === 'mascot' ? avatar.id : undefined,
    color: row.bot?.avatarColor ?? undefined,
    icon: row.icon?.type === 'lucide' ? row.icon.name : undefined
  }
}
type Computer = { id: string; name: string; updated: number; rows: ReturnType<typeof encodeRow>[] }
export function snapshotHosts(
  hosts: ShareHost[],
  targets: ShareTarget[],
  online: string[],
  now: number
) {
  return hosts.map(({ id, name }) => {
    const counts = new Map<string, number>()
    const rows = targets
      .filter((t) => t.hostId === id)
      .filter((t) => {
        if (t.home || t.fresh) {
          return true
        }
        const key = t.bot?.id ?? t.projectKey ?? ''
        const count = counts.get(key) ?? 0
        counts.set(key, count + 1)
        return count < (t.bot ? 10 : 20)
      })
      .map(encodeRow)
    return { id, name: label(name) ?? '', updated: online.includes(id) ? now : 0, rows }
  })
}
export function snapshotJSON(hosts: Computer[], previous: string | null) {
  let old: Computer[] = []
  try {
    const data = JSON.parse(previous ?? 'null')
    if (data?.version === 2 && Array.isArray(data.hosts)) {
      old = data.hosts
    }
  } catch {
    console.warn('[share] invalid snapshot')
  }
  const next = hosts.map((h) => {
    const cached = old.find((o) => o?.id === h.id && Array.isArray(o.rows))
    return !h.updated && cached
      ? { ...cached, name: label(h.name) ?? '' }
      : { ...h, name: label(h.name) ?? '' }
  })
  let remaining = 500
  const snapshot = {
    version: 2,
    hosts: next.map((h) => ({
      ...h,
      rows: h.rows.filter((r) => r.home || r.fresh || remaining-- > 0)
    }))
  }
  const bytes = (value: string) => new TextEncoder().encode(value).length
  let json = JSON.stringify(snapshot)
  while (bytes(json) > 1024 * 1024) {
    const largest = snapshot.hosts.reduce((a, b) => (a.rows.length > b.rows.length ? a : b))
    if (!largest.rows.length) {
      throw new Error('Snapshot too large')
    }
    largest.rows.sort((a, b) => Number(b.home || b.fresh) - Number(a.home || a.fresh))
    largest.rows.length = Math.floor(largest.rows.length * 0.8)
    json = JSON.stringify(snapshot)
  }
  return json
}
