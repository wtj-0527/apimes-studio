import { refreshRuntimeEnvironmentCatalog } from '@/runtime/rpc/environment-revisions/runtime-environment-pairing-refresh'
import { clearRuntimeCompatibilityCache } from '@/runtime/rpc/compatibility/runtime-compatibility-cache'
import { useAppStore } from '@/store/index'
import { refreshRuntimeSidebar } from '@/hooks/ipc-events/workspace-catalog/runtime-sidebar-refresh'

/** Shows a computer whose pairing was just saved or replaced. */
export async function refreshPairedComputer(environmentId: string): Promise<void> {
  clearRuntimeCompatibilityCache(environmentId)
  await refreshRuntimeEnvironmentCatalog()
  await useAppStore.getState().readRuntimeHostStatusSnapshots()
}

/** Opens a computer paired by code; the first connection can take most of a minute. */
export async function connectSavedComputer(
  environmentId: string,
  signal: AbortSignal
): Promise<boolean> {
  const response = await window.api.runtimeEnvironments.connect({
    selector: environmentId,
    timeoutMs: 45_000
  })
  if (signal.aborted) {
    return false
  }
  await refreshPairedComputer(environmentId)
  if (response.ok) {
    await refreshRuntimeSidebar(environmentId)
  }
  return response.ok
}
