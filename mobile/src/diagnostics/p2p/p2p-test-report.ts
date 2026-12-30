import * as z from 'zod'
import type { P2pDiagnosticsRecord } from './p2p-diagnostics-records'

const count = z.number().int().nonnegative().max(999)
const side = z
  .object({
    mapping: z.enum(['endpoint-independent', 'endpoint-dependent', 'no-stun-response', 'unknown']),
    counts: z.object({ srflxV4: count, srflxV6: count })
  })
  .nullable()
  .catch(null)
const word = z
  .string()
  .regex(/^[A-Za-z][A-Za-z-]{0,29}$/)
  .catch('unknown')
const test = z.object({
  at: z.number().int().nonnegative(),
  ok: z.boolean(),
  network: word,
  failedAt: word,
  phoneNat: side,
  desktopNat: side
})

const nat = (name: string, value: z.infer<typeof side>) =>
  value
    ? `${name}=${value.mapping} ${name}-ipv4=${value.counts.srflxV4} ${name}-ipv6=${value.counts.srflxV6}`
    : `${name}=unknown`

/** The latest P2P tests for the copied report: NAT kinds and how many public addresses, never one. */
export function p2pTestLines(records: readonly P2pDiagnosticsRecord[]): string[] {
  return records.slice(-5).flatMap((record) => {
    const { success, data } = test.safeParse(record)
    return success
      ? [
          [
            data.at,
            data.network,
            data.ok ? 'ok' : `failed=${data.failedAt}`,
            nat('phone', data.phoneNat),
            nat('computer', data.desktopNat)
          ].join(' ')
        ]
      : []
  })
}
