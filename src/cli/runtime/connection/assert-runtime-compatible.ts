import {
  describeRuntimeCompatBlock,
  evaluateRuntimeStatusCompat
} from '../../../shared/remote-runtime/protocol/protocol-compat'
import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeClientError } from './types'

export function assertRuntimeCompatible(status: Partial<RuntimeStatus>, server: string): void {
  const verdict = evaluateRuntimeStatusCompat(status)
  if (verdict.kind === 'blocked') {
    throw new RuntimeClientError(
      'incompatible_runtime',
      describeRuntimeCompatBlock(verdict, server)
    )
  }
}
