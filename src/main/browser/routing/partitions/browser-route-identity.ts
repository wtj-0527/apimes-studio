import { createHash } from 'node:crypto'
import {
  escapeForRegExp,
  orcaPartitionName
} from '../../../../shared/branding/apimes-machine-names'

const MAX_IDENTITY_LENGTH = 512
const PARTITION_IDENTITY_VERSION = 1

export type BrowserRoutePartitionIdentity = Readonly<{
  orcaProfileId: string
  browserProfileId: string
  authorityConnectionIdentity: string
  executionHostIdentity: string
}>

export type DerivedBrowserRoutePartition = Readonly<{
  partition: string
  bindingFingerprint: string
}>

export function deriveBrowserRoutePartition(
  identity: BrowserRoutePartitionIdentity
): DerivedBrowserRoutePartition {
  const components = [
    ['orca-profile', identity.orcaProfileId],
    ['browser-profile', identity.browserProfileId],
    ['authority-connection', identity.authorityConnectionIdentity],
    ['execution-host', identity.executionHostIdentity]
  ] as const
  for (const [, value] of components) {
    if (
      typeof value !== 'string' ||
      value.length === 0 ||
      Buffer.byteLength(value, 'utf8') > MAX_IDENTITY_LENGTH
    ) {
      throw new Error('browser_route_partition_identity_invalid')
    }
  }

  return {
    partition: `${orcaPartitionName(`orca-browser-v${PARTITION_IDENTITY_VERSION}-`)}${digest([
      'orca-browser-route-partition',
      PARTITION_IDENTITY_VERSION,
      ...components
    ])}`,
    bindingFingerprint: digest([
      'orca-browser-route-partition-binding',
      PARTITION_IDENTITY_VERSION,
      ...components
    ])
  }
}

// Lifecycle ownership must remain derivable without a live connection.
export function deriveBrowserRoutePartitionStorageScope(scope: {
  orcaProfileId: string
  environmentId: string
}): string {
  return digest([
    'orca-browser-route-partition-scope',
    PARTITION_IDENTITY_VERSION,
    ['orca-profile', scope.orcaProfileId],
    ['environment', scope.environmentId]
  ])
}

// Use a distinct digest domain for direct SSH ownership, independent of paired environments.
export function deriveLocalSshBrowserRoutePartitionStorageScope(scope: {
  orcaProfileId: string
  targetId: string
}): string {
  return digest([
    'orca-browser-route-partition-scope',
    PARTITION_IDENTITY_VERSION,
    ['orca-profile', scope.orcaProfileId],
    ['local-ssh-target', scope.targetId]
  ])
}

export function isBrowserRoutePartition(value: string): boolean {
  return new RegExp(`^${escapeForRegExp(orcaPartitionName('orca-browser-v1-'))}[a-f0-9]{64}$`).test(
    value
  )
}

function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value), 'utf8').digest('hex')
}
