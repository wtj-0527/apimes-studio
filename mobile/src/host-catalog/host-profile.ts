import { z } from 'zod'
import {
  MobileRelayEndpointSchema,
  type MobileRelayEndpoint
} from '../../../src/shared/remote-runtime/relay/mobile-relay-credential-contract'
import { NODE_PLATFORM_NAMES } from '../transport/connection/mobile-runtime-host-platform'
import { salvagedOptional } from '../../../src/shared/validation/zod-salvage'
import type { HostMachine } from '../../../src/shared/execution-host/host-machine-line'
import { HostMachineSchema } from '../transport/hosts/host-status-reply-schema'

export type HostProfile = {
  id: string
  // Resolved display name; an OS-only desktop report preserves the last adopted name.
  name: string
  // This phone’s rename overrides the desktop’s machine name.
  personalName?: string
  // Last desktop-reported name, retained offline and across restarts.
  relayTrialEndsAt?: number
  lastKnownMachineName?: string
  lastKnownHostPlatform?: NodeJS.Platform
  lastKnownHostMachine?: HostMachine
  // Last verified store identity from status.get, retained offline across restarts.
  lastKnownInstallationId?: string
  endpoint: string
  /**
   * Who chose `endpoint`: 'host' once the desktop lists it as one of its own addresses, so it may follow
   * the desktop when that address goes away; 'manual' after Edit Host, never rewritten. Absent means not
   * yet seen in the desktop's list (pairing, or a row from before origins), so a tunnel is never followed.
   */
  directEndpointOrigin?: HostDirectEndpointOrigin
  deviceToken: string
  publicKeyB64: string
  /** App pages receive this instead of the pairing key. */
  pairedPeerFingerprint?: string
  lastConnected: number
  /** The phone's sign-in that brought this computer; it is there only with that one. Absent when paired by code. */
  openedBy?: string
  /** The account's mark for this install, which stays when the computer's data is wiped and its key changes. */
  installMark?: string
  /** Keys of computers known not to be this one. */
  apartFrom?: string[]
  /** The account says a copy of this computer runs too, so it is never another one after a wipe. */
  copied?: boolean
  /** The host merged into this one, until all it had on this phone has moved here. `installationId`: its
   *  installation, where no other host reaches that one. */
  merging?: { hostId: string; installationId?: string }
  /** Hosts merged into this one, which their drafts are still kept under. */
  mergedFrom?: string[]
  /** The keys those hosts had. */
  formerKeys?: string[]
  /** Their workspaces, which may hold drafts. */
  formerWorkspaces?: { id: string; name?: string; executionHost?: string }[]
  /** Only on a page: the app says this one stays listed, which it knows from the account's list. */
  keptByAccount?: true
  /** Only on a page, in place of `openedBy`: which sign-in opened it stays in the app. */
  openedByAccount?: true
  /** Set by Disconnect; pairing again drops it. */
  userDisconnected?: boolean
  /** Relay routing, joined from the overlay; only `setRelayRouting` and pairing write it. */
  relay?: MobileRelayEndpoint
}

export type HostDirectEndpointOrigin = 'host' | 'manual'

export type HostCredentialStatus = 'ready' | 'temporarily-unavailable' | 'missing'

export type HostCatalogEntry = Omit<HostProfile, 'deviceToken'> & {
  credentialStatus: HostCredentialStatus
  profile: HostProfile | null
}

// Salvage unknown/empty platform values independently so persisting them cannot drop the paired host.
// Keep outer optional() so the inferred key remains optional.
const hostNameIdentityFields = {
  personalName: salvagedOptional('personalName', z.string().min(1)).optional(),
  relayTrialEndsAt: salvagedOptional(
    'relayTrialEndsAt',
    z.number().int().positive().max(8640000000000000)
  ).optional(),
  lastKnownMachineName: salvagedOptional('lastKnownMachineName', z.string().min(1)).optional(),
  lastKnownHostPlatform: salvagedOptional(
    'lastKnownHostPlatform',
    z.enum(NODE_PLATFORM_NAMES)
  ).optional(),
  lastKnownHostMachine: salvagedOptional('lastKnownHostMachine', HostMachineSchema).optional(),
  lastKnownInstallationId: salvagedOptional('lastKnownInstallationId', z.string().min(1)).optional()
}
const directEndpointOriginField = salvagedOptional(
  'directEndpointOrigin',
  z.enum(['host', 'manual'])
).optional()

const openedByField = salvagedOptional('openedBy', z.string().min(1)).optional()

export const HostProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  ...hostNameIdentityFields,
  endpoint: z.string().min(1),
  directEndpointOrigin: directEndpointOriginField,
  deviceToken: z.string().min(1),
  publicKeyB64: z.string().min(1),
  lastConnected: z.number().finite(),
  openedBy: openedByField,
  relay: MobileRelayEndpointSchema.optional()
})

// Never persist deviceToken in AsyncStorage; join it from Keychain when loading the host.
export const StoredHostProfileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  ...hostNameIdentityFields,
  endpoint: z.string().min(1),
  directEndpointOrigin: directEndpointOriginField,
  publicKeyB64: z.string().min(1),
  lastConnected: z.number().finite(),
  openedBy: openedByField,
  installMark: salvagedOptional('installMark', z.string().min(1)).optional(),
  apartFrom: salvagedOptional('apartFrom', z.array(z.string())).optional(),
  copied: salvagedOptional('copied', z.boolean()).optional(),
  merging: salvagedOptional(
    'merging',
    z.object({ hostId: z.string(), installationId: z.string().optional() })
  ).optional(),
  mergedFrom: salvagedOptional('mergedFrom', z.array(z.string())).optional(),
  formerKeys: salvagedOptional('formerKeys', z.array(z.string())).optional(),
  formerWorkspaces: salvagedOptional(
    'formerWorkspaces',
    z.array(
      z.object({
        id: z.string(),
        name: z.string().optional(),
        executionHost: z.string().optional()
      })
    )
  ).optional(),
  userDisconnected: salvagedOptional('userDisconnected', z.boolean()).optional()
})

export type StoredHostProfile = z.infer<typeof StoredHostProfileSchema>
