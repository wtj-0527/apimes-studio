import { randomUUID } from 'node:crypto'
import type { Grant } from './desktop-api'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../ipc/runtime-environments/catalog/runtime-environment-registry-root'
import {
  addEnvironmentFromPairingCode,
  listEnvironments,
  removeEnvironment,
  updateEnvironmentFromPairingCode
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { RuntimeEnvironmentStoreError } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import {
  findEnvironmentWithHostKey,
  sameHostKeyB64
} from '../../../shared/remote-runtime/host-catalog/runtime-environment-host-key-match'
import {
  runtimePairingRepairRoute,
  type KnownRuntimeEnvironment
} from '../../../shared/remote-runtime/host-catalog/runtime-environments'

export function findGrant(grants: readonly Grant[], environmentId: string, hostKey: string) {
  return grants.find(
    (g) => g.environmentId === environmentId && sameHostKeyB64(g.hostPublicKeyB64, hostKey)
  )
}

export async function removeSavedComputer(environmentId: string) {
  try {
    await removeEnvironment(getRuntimeEnvironmentRegistryRoot(), environmentId)
  } catch {
    return
  }
  publishRuntimeEnvironmentCatalogChanged()
}

/** The saved computer a claim re-pairs: the requested one, or the one this code turns out to be for. */
export async function savedComputer(hostKey: string, requested?: string) {
  const saved = await listEnvironments(getRuntimeEnvironmentRegistryRoot())
  const match = findEnvironmentWithHostKey(saved, hostKey)
  if (requested && match?.id !== requested) {
    throw new Error('different_computer')
  }
  if (match && runtimePairingRepairRoute(match) !== 'access-link') {
    throw new Error('duplicate')
  }
  return match
}

export async function registerHost(g: Grant, saved?: KnownRuntimeEnvironment) {
  const root = getRuntimeEnvironmentRegistryRoot()
  const desktop = { id: randomUUID(), grantId: g.grantId, hostPublicKeyB64: g.hostPublicKeyB64 }
  try {
    const env = saved
      ? await updateEnvironmentFromPairingCode(root, saved.id, { pairingCode: '', desktop })
      : await addEnvironmentFromPairingCode(root, { name: g.name, pairingCode: '', desktop })
    g.environmentId = env.id
    g.name = env.name
  } catch (error) {
    const code =
      error instanceof RuntimeEnvironmentStoreError ? error.pairingFailure?.errorCode : undefined

    if (code && (saved || code.startsWith('alreadyPaired'))) {
      throw new Error('duplicate')
    }
    throw error
  }
}
