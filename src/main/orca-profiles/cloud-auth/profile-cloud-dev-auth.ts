import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { readConnectorStudioPlan } from '../../../shared/bots/connector-access'
import type {
  OrcaCloudCapabilities,
  OrcaCloudOrgSummary
} from '../../../shared/orca-profiles/orca-profiles'
import type { OrcaCloudSessionExchangeResponse } from '../cloud-session/profile-cloud-session-exchange'

const DEV_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000

function cleanEnvString(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim()
  return trimmed || fallback
}

function defaultDevOrganizations(): OrcaCloudOrgSummary[] {
  return [
    { orgId: 'dev-personal', name: 'Personal', role: 'Owner' },
    { orgId: 'dev-acme', name: 'Acme Dev', role: 'Admin' }
  ]
}

// A JSON file of extra flags and a `studioPlan`, read on every dev sign-in and refresh, so a dev run can
// walk through the connector's Studio plan states.
function devCapabilityOverrides(): Partial<OrcaCloudCapabilities> {
  const path = process.env.APIMES_STUDIO_CLOUD_DEV_CAPABILITIES_FILE?.trim()
  if (!path) {
    return {}
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>
    const studioPlan = readConnectorStudioPlan(parsed.studioPlan)
    return {
      flags: Object.fromEntries(
        Object.entries((parsed.flags as Record<string, unknown> | undefined) ?? {}).filter(
          (entry): entry is [string, boolean] => typeof entry[1] === 'boolean'
        )
      ),
      ...(studioPlan ? { studioPlan } : {})
    }
  } catch {
    return {}
  }
}

function devCapabilities(): OrcaCloudCapabilities {
  const overrides = devCapabilityOverrides()
  return {
    ...(overrides.studioPlan ? { studioPlan: overrides.studioPlan } : {}),
    flags: {
      ...overrides.flags,
      share: true,
      team: true,
      'share.create': true,
      'share.manage': true,
      'relay.use': true,
      'team.member': true,
      'enterprise.sso': true
    },
    refreshedAt: Date.now()
  }
}

function devToken(prefix: string): string {
  return `${prefix}-${randomUUID()}`
}

export function createDevOrcaCloudSession(
  args: {
    localProfileId?: string
    cloudProfileId?: string
    orgId?: string
  } = {}
): OrcaCloudSessionExchangeResponse {
  const organizations = defaultDevOrganizations()
  const selectedOrg = organizations.find((organization) => organization.orgId === args.orgId)
  const cloudProfileId =
    args.cloudProfileId ??
    (args.localProfileId ? `dev-cloud-${args.localProfileId}` : `dev-cloud-${randomUUID()}`)

  return {
    accessToken: devToken('dev-access'),
    refreshToken: devToken('dev-refresh'),
    expiresAt: Date.now() + DEV_SESSION_TTL_MS,
    cloud: {
      cloudProfileId,
      userId: cleanEnvString(process.env.APIMES_STUDIO_CLOUD_DEV_USER_ID, 'dev-user'),
      email: cleanEnvString(process.env.APIMES_STUDIO_CLOUD_DEV_EMAIL, 'dev@orca.local'),
      displayName: cleanEnvString(process.env.APIMES_STUDIO_CLOUD_DEV_DISPLAY_NAME, 'Orca Dev'),
      activeOrgId: selectedOrg?.orgId,
      activeOrgName: selectedOrg?.name,
      linkedAt: Date.now()
    },
    organizations,
    capabilities: devCapabilities()
  }
}
