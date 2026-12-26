import type { RuntimeStatus } from '../../../shared/remote-runtime/session-graph/runtime-session-contracts'
import { RuntimeClientError } from './types'
import {
  describeRuntimeCompatBlock,
  evaluateRuntimeCompat
} from '../../../shared/remote-runtime/protocol/protocol-compat'
import * as versions from '../../../shared/remote-runtime/protocol/protocol-version'
export function assertRuntimeCompatible(status: RuntimeStatus): void {
  const verdict = evaluateRuntimeCompat({
    clientProtocolVersion: versions.RUNTIME_PROTOCOL_VERSION,
    minCompatibleServerProtocolVersion: versions.MIN_COMPATIBLE_RUNTIME_SERVER_VERSION,
    serverProtocolVersion: status.runtimeProtocolVersion ?? status.protocolVersion,
    serverMinCompatibleClientProtocolVersion:
      status.minCompatibleRuntimeClientVersion ?? status.minCompatibleMobileVersion
  })
  if (verdict.kind === 'blocked') {
    throw new RuntimeClientError('incompatible_runtime', describeRuntimeCompatBlock(verdict))
  }
}
