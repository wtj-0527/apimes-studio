import { limitShareChats } from '../../../src/shared/ai-vault/share-directory-limit'
import { parseBotAvatar } from '../../../src/shared/bot-avatar'
import { selectionKey, isWorker, shareBotGroup } from './share-directory'
import type { ShareTarget } from './share-targets'
import type { ShareHost } from './share-status'
const label = (text?: string) => text?.replace(/(?:[A-Za-z]:)?[/\\][^\s]+/g, '…').slice(0, 128)
export function branchHints(targets: ShareTarget[]) {
  const groups = new Map<string, ShareTarget[]>()
  for (const row of targets) {
    if (!row.bot || row.home) {
      continue
    }
    const key = JSON.stringify([
      shareBotGroup(row),
      label(row.title)?.trim().normalize().toLowerCase()
    ])
    const group = groups.get(key) ?? []
    group.push(row)
    groups.set(key, group)
  }
  const hints = new Map<ShareTarget, string>()
  for (const rows of groups.values()) {
    if (rows.length < 2) {
      continue
    }
    const keys = rows.map(selectionKey)
    let length = 6
    while (length < 64 && new Set(keys.map((k) => k.slice(0, length))).size < keys.length) {
      length += 2
    }
    rows.forEach((row, i) => hints.set(row, `#${keys[i].slice(0, length).toUpperCase()}`))
  }
  return hints
}
function encodeRow(row: ShareTarget, hint?: string) {
  const avatar = parseBotAvatar(row.bot?.avatar ?? null)
  return {
    key: selectionKey(row),
    hint,
    project: row.projectKey,
    group: shareBotGroup(row),
    server: label(row.serverLabel),
    agent:
      row.bot && !row.home && row.agentType && /^[a-z0-9_-]{1,48}$/i.test(row.agentType)
        ? row.agentType
        : undefined,
    state: row.bot && row.dotState !== 'idle' ? row.dotState : undefined,
    observed: row.dotState && row.dotState !== 'idle' ? row.observed : undefined,
    failed: (row.home && row.treeState === 'failed') || undefined,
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
type Computer = {
  displayIndex?: number
  id: string
  name: string
  updated: number
  rows: ReturnType<typeof encodeRow>[]
}
export function snapshotHosts(
  hosts: ShareHost[],
  targets: ShareTarget[],
  online: string[],
  now: number
): Computer[] {
  return hosts.map(({ id, name }) => {
    const groups = new Map<string, ShareTarget[]>()
    const choices = targets.filter((t) => t.hostId === id)
    for (const row of choices) {
      if (row.home || row.fresh) {
        continue
      }
      const key = shareBotGroup(row) ?? row.projectKey ?? ''
      const group = groups.get(key) ?? []
      group.push(row)
      groups.set(key, group)
    }
    const allowed = new Set(
      [...groups.values()].flatMap((group) =>
        limitShareChats(group, group[0].bot ? 10 : 20, isWorker)
      )
    )
    const hints = branchHints(choices)
    const rows = choices
      .filter((t) => t.home || t.fresh || allowed.has(t))
      .map((row) => encodeRow(row, hints.get(row)))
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
      ? {
          ...cached,
          name: label(h.name) ?? '',
          displayIndex: undefined,
          rows: cached.rows.map((r) =>
            r.state ? { ...r, state: undefined, observed: undefined } : r
          )
        }
      : { ...h, name: label(h.name) ?? '', displayIndex: undefined }
  })
  const chats = next.flatMap((h) => h.rows.filter((r) => !r.home && !r.fresh))
  const allowed = new Set(limitShareChats(chats, 500, (r) => r.worker))
  const snapshot = {
    version: 2,
    hosts: next.map((h) => ({
      ...h,
      rows: h.rows.filter((r) => r.home || r.fresh || allowed.has(r))
    }))
  }
  const bytes = (value: string) => new TextEncoder().encode(value).length
  let json = JSON.stringify(snapshot)
  while (bytes(json) > 1024 * 1024) {
    if (snapshot.hosts.some((h) => h.rows.some((r) => r.worker))) {
      for (const h of snapshot.hosts) {
        h.rows = h.rows.filter((r) => !r.worker)
      }
      json = JSON.stringify(snapshot)
      continue
    }
    const largest = snapshot.hosts.reduce((a, b) => (a.rows.length > b.rows.length ? a : b))
    if (!largest.rows.length) {
      throw new Error('Snapshot too large')
    }
    largest.rows.sort((a, b) => Number(b.home || b.fresh) - Number(a.home || a.fresh))
    largest.rows.length = Math.floor(largest.rows.length * 0.8)
    json = JSON.stringify(snapshot)
  }
  // Preserve the original default target and chat budget, even for a full snapshot.
  const ordered = snapshot.hosts.map((host, i) => ({
    ...host,
    displayIndex: hosts[i].displayIndex ?? old.find((o) => o?.id === host.id)?.displayIndex
  }))
  const display = JSON.stringify({ ...snapshot, hosts: ordered })
  return bytes(display) <= 1024 * 1024 ? display : json
}
