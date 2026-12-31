import { randomUUID } from 'node:crypto'
import type { Grant } from './desktop-api'
import { desktopEndpoint } from '../../../shared/apimes/desktop-remote'
import { publishRuntimeEnvironmentCatalogChanged } from '../../ipc/runtime-environments/catalog/runtime-environment-catalog-broadcast'
import { getRuntimeEnvironmentRegistryRoot } from '../../runtime/environments/catalog/runtime-environment-registry-root'
import {
  addEnvironmentFromPairingCode,
  listEnvironments,
  removeEnvironment,
  replaceEnvironmentPairing,
  updateEnvironmentFromPairingCode
} from '../../../shared/remote-runtime/host-store/runtime-environment-store'
import { RuntimeEnvironmentStoreError } from '../../../shared/remote-runtime/host-store/runtime-environment-store-records'
import {
  findEnvironmentWithHostKey,
  sameHostKeyB64
} from '../../../shared/remote-runtime/host-catalog/runtime-environment-host-key-match'
import {
  getPreferredPairingOffer,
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

export const usesAccount = (environment: KnownRuntimeEnvironment) =>
  environment.endpoints.some(({ endpoint }) => desktopEndpoint(endpoint))

/** Undoes what `grantId` replaced. False when it could not be written, so the caller must keep its copy. */
export async function restoreSavedPairing(link: KnownRuntimeEnvironment, grantId: string) {
  const root = getRuntimeEnvironmentRegistryRoot()
  try {
    const current = (await listEnvironments(root)).find((row) => row.id === link.id)
    // The computer may have been removed or paired again since, also from another account.
    if (current?.pairedDeviceId === `desktop:${grantId}`) {
      await replaceEnvironmentPairing(root, link.id, getPreferredPairingOffer(link), {
        now: Date.now(),
        runtimeId: link.runtimeId ?? undefined,
        hostPlatform: link.hostPlatform,
        connectionDependency: link.connectionDependency,
        expectedPairingRevision: current.pairingRevision
      })
    }
  } catch {
    return false
  }
  publishRuntimeEnvironmentCatalogChanged()
  return true
}

export const savedComputers = () => listEnvironments(getRuntimeEnvironmentRegistryRoot())

/** The saved computer a claim re-pairs: the requested one, or the one this code turns out to be for.
 *  `replaces` is the one this computer was before its data was wiped. */
export async function savedComputer(hostKey: string, requested?: string, replaces?: string) {
  const saved = await savedComputers()
  const match = findEnvironmentWithHostKey(saved, hostKey)
  const earlier = !match && replaces ? saved.find((one) => one.id === replaces) : undefined
  if (earlier) {
    return runtimePairingRepairRoute(earlier) === 'access-link' ? earlier : undefined
  }
  if (requested && match?.id !== requested) {
    throw new Error('different_computer')
  }
  // Only Re-pair may replace an access link, which works without an account.
  if (
    match &&
    (runtimePairingRepairRoute(match) !== 'access-link' || (!requested && !usesAccount(match)))
  ) {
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
