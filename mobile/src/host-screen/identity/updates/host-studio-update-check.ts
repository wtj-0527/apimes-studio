import { errorMessage } from '../../../../../src/shared/errors/error-message'
// APIMes fork layer: the phone's Check for updates on the computer's own updater. Upstream's flow
// only reads the updater; this asks it to check, and keeps what came of that per computer.
import { useCallback, useSyncExternalStore } from 'react'
import { describeRemoteServerUpdateError } from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-entry'
import type { RpcClientContextValue } from '../../../transport/connection/rpc-client-context-contract'
import {
  discardHostOrcaUpdate,
  readHostOrcaUpdateState,
  runHostOrcaUpdaterStage,
  settleHostOrcaUpdate
} from './host-orca-update'
import { PHONE_UPDATE_TIMING } from './host-orca-update-entry'
import { createKeyedUpdateListeners } from './keyed-update-listeners'
import type { RemoteServerUpdaterSnapshot } from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type { RemoteServerUpdateStageTransport } from '../../../../../src/shared/remote-runtime/host-updates/remote-server-update-stages'
import {
  pollRemoteServerUpdater,
  RemoteServerUpdaterStatusError
} from '../../../../../src/shared/remote-runtime/host-updates/remote-server-updater-polling'

// A feed read times out at 8 s on the computer; a minute covers a slow network and a retry.
const CHECK_TIMEOUT_MS = 60_000

const answered = (snapshot: RemoteServerUpdaterSnapshot): boolean =>
  snapshot.status.state !== 'checking' && snapshot.status.state !== 'idle'

/** Starts a check and waits for the updater's answer: offered, up to date, or already under way. */
export async function checkRemoteServerUpdater(
  environmentId: string,
  transport: Pick<RemoteServerUpdateStageTransport, 'check' | 'getUpdaterStatus' | 'wait' | 'now'>,
  timing: { pollIntervalMs: number }
): Promise<RemoteServerUpdaterSnapshot> {
  const first = await transport.check(environmentId, {})
  if (first.status.state === 'error') {
    throw new RemoteServerUpdaterStatusError(first.status)
  }
  if (answered(first)) {
    return first
  }
  return await pollRemoteServerUpdater(
    environmentId,
    transport,
    { operationTimeoutMs: CHECK_TIMEOUT_MS, pollIntervalMs: timing.pollIntervalMs },
    answered,
    () => undefined
  )
}

export type HostStudioUpdateCheck =
  | { state: 'checking' }
  | { state: 'done' }
  | { state: 'failed'; error: string }

const checks = new Map<string, HostStudioUpdateCheck>()
const listeners = createKeyedUpdateListeners()

function setCheck(hostId: string, check: HostStudioUpdateCheck | null): void {
  if (check) {
    checks.set(hostId, check)
  } else if (!checks.delete(hostId)) {
    return
  }
  listeners.notify([hostId])
}

/** Asks the computer to check now and follows it to an answer; its own window shows the same check. */
export async function checkHostStudioUpdate(
  connections: RpcClientContextValue,
  hostId: string
): Promise<void> {
  if (readHostOrcaUpdateState(hostId).busy || checks.get(hostId)?.state === 'checking') {
    return
  }
  // A failed or finished run from before would hide what this check finds.
  discardHostOrcaUpdate(hostId)
  settleHostOrcaUpdate(hostId)
  setCheck(hostId, { state: 'checking' })
  let failure: string | null = null
  try {
    await runHostOrcaUpdaterStage(connections, hostId, async (transport) => {
      try {
        return await checkRemoteServerUpdater(hostId, transport, PHONE_UPDATE_TIMING)
      } catch (error) {
        failure = describeRemoteServerUpdateError(transport, error)
        return null
      }
    })
  } catch (error) {
    failure = errorMessage(error)
  }
  setCheck(hostId, failure === null ? { state: 'done' } : { state: 'failed', error: failure })
}

/** Forgets a check once Edit computer closes; the next visit starts from the computer's status. */
export function forgetHostStudioUpdateCheck(hostId: string): void {
  setCheck(hostId, null)
}

export function readHostStudioUpdateCheck(hostId: string): HostStudioUpdateCheck | null {
  return checks.get(hostId) ?? null
}

export function useHostStudioUpdateCheck(hostId: string): HostStudioUpdateCheck | null {
  const subscribe = useCallback(
    (listener: () => void) => listeners.subscribeKey(hostId, listener),
    [hostId]
  )
  const read = () => readHostStudioUpdateCheck(hostId)
  return useSyncExternalStore(subscribe, read, read)
}
