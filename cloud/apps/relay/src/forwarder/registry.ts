import { createHmac } from 'node:crypto'
import { join } from 'node:path'
import { z } from 'zod'
import { ReportJournal } from '../accounts/report-journal.js'
import type { FleetNode } from './fleet-config.js'

export const registration = z.object({
  generation: z.string().uuid(),
  name: z.string().trim().min(1).max(80),
  url: z.string(),
  capacity: z.number().int().min(1).max(10000),
  max_mbps: z.number().positive().max(100000)
})
export function registeredNode(id: string, spec: z.infer<typeof registration>, journal: ReportJournal): FleetNode {
  const root = process.env.APIMES_STUDIO_RELAY_REGISTRY_ROOT
  const domain = process.env.APIMES_STUDIO_RELAY_REGISTRY_DOMAIN
  const address = new URL(spec.url)
  if (
    !root ||
    root.length < 32 ||
    !domain ||
    address.protocol !== 'https:' ||
    address.origin !== spec.url ||
    address.port ||
    !address.hostname.endsWith(`.${domain}`) ||
    id === journal.api.cell
  ) {
    throw new Error('invalid relay registration')
  }
  const derive = (kind: string) =>
    createHmac('sha256', root).update([kind, id, spec.generation].join(':')).digest('hex')
  return {
    ...spec,
    id,
    enabled: true,
    limit_bytes: 1e15,
    key: derive('peer'),
    batch: derive('batch'),
    previous: undefined
  }
}
export function attachJournal(journal: ReportJournal, dir: string, node: FleetNode) {
  const path = join(journal.directory ?? dir, `registered-${node.id}-${node.generation}.sqlite`)
  const peer = new ReportJournal(
    path,
    journal.api,
    journal.admin,
    { cell: node.id, url: journal.api.url, secret: node.batch },
    'scheduler'
  )
  journal.peers.set(node.id, peer)
}
