// The host's one BotHeldActions: its file in the profile, its items store, and the cloud it sends to.
import { postConnectorAction } from '../connector-cloud/connector-actions'
import { getProfileUserDataPath } from '../orca-profiles/profile-storage-paths'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { BotHeldActions } from './bot-held-actions'
import { BotHeldActionsStore, heldActionsFile } from './bot-held-actions-store'

const SEND_TIMEOUT_MS = 30_000
const byRuntime = new WeakMap<OrcaRuntimeService, BotHeldActions>()

export function runtimeHeldActions(runtime: OrcaRuntimeService): BotHeldActions {
  let held = byRuntime.get(runtime)
  if (!held) {
    held = new BotHeldActions(
      new BotHeldActionsStore(heldActionsFile(getProfileUserDataPath())),
      () => runtime.botItems.store(),
      async (request) => {
        const cloud = runtime.getConnectorCloud()
        if (!cloud) {
          return {
            ok: false,
            refusal: 'connector_not_connected',
            message: 'Not signed in to APIMes Cloud.'
          }
        }
        const answer = await postConnectorAction(
          cloud,
          request,
          AbortSignal.timeout(SEND_TIMEOUT_MS)
        )
        return answer.ok
          ? answer.value
          : {
              ok: false,
              refusal: answer.error ?? 'connector_unavailable',
              message: `APIMes Cloud didn't take it (${answer.status ?? 'no answer'}).`
            }
      }
    )
    byRuntime.set(runtime, held)
  }
  return held
}
