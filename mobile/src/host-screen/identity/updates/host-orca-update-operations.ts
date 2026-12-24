import { cardActions } from '../../../../../src/shared/updater/update-card'
// The updater RPCs Edit computer's Orca row and update sheet use; all run on the computer itself.
import * as z from 'zod'
import type {
  RemoteServerUpdateInstallResult,
  RemoteServerUpdateRestartImpact,
  RemoteServerUpdaterSnapshot,
  RemoteServerUpdateSupport
} from '../../../../../src/shared/remote-runtime/host-catalog/remote-server-update'
import type {
  ChangelogData,
  UpdateStatus
} from '../../../../../src/shared/updater/update-status-types'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../../transport/rpc/rpc-operation-result-reader'
import type { RpcMethodName } from '../../../../../src/shared/rpc-contract/rpc-params-catalog.generated'

const DelayedUpdateSchema = z.object({
  version: z.string(),
  releasedAt: z.string(),
  availableAt: z.string(),
  delayDays: z.number()
})

// APIMes fork: Edit computer shows an offered update's notes when the computer has them.
const ChangelogSchema = z
  .looseObject({
    release: z.looseObject({
      title: z.string(),
      description: z.string(),
      releaseNotesUrl: z.string()
    }),
    releasesBehind: z.number().nullable().catch(null)
  })
  .transform((changelog): ChangelogData => ({
    release: {
      title: changelog.release.title,
      description: changelog.release.description,
      releaseNotesUrl: changelog.release.releaseNotesUrl
    },
    releasesBehind: changelog.releasesBehind
  }))

// Only the states the sheet acts on are read closely; any other one reads as idle, so a newer host's
// state never fails the read.
const StatusSchema = z.looseObject({ state: z.string() }).transform((raw, ctx): UpdateStatus => {
  const fields = z
    .looseObject({
      version: z.string().optional().catch(undefined),
      transferred: z.number().nonnegative().optional().catch(undefined),
      total: z.number().nonnegative().optional().catch(undefined),
      bytesPerSecond: z.number().nonnegative().optional().catch(undefined),
      percent: z.number().optional().catch(undefined),
      message: z.string().optional().catch(undefined),
      installBlock: z
        .object({
          reason: z.enum(['running-instances', 'busy', 'unresponsive']),
          instances: z.array(
            z.object({
              pid: z.number().int().positive(),
              kind: z.enum(['window', 'server', 'browser', 'unknown'])
            })
          )
        })
        .optional()
        .catch(undefined),
      teamRestart: z
        .union([
          z.object({
            deadlineAt: z.number(),
            phase: z.literal('countdown'),
            countdownEndsAt: z.number()
          }),
          z.object({
            deadlineAt: z.number(),
            phase: z.enum(['ready', 'snoozed', 'waiting-for-agents', 'retry-next-launch', 'manual'])
          })
        ])
        .optional()
        .catch(undefined),
      unsupportedSystemUpdate: z
        .object({ version: z.string(), minimumMacosVersion: z.string() })
        .optional()
        .catch(undefined),
      // Older hosts omit the code; a malformed one keeps the English message instead of failing the read.
      messageCode: z.string().optional().catch(undefined),
      messageParams: z
        .record(z.string(), z.union([z.string(), z.number()]))
        .optional()
        .catch(undefined),
      installing: z.boolean().optional().catch(undefined),
      failurePhase: z.enum(['download', 'install']).optional().catch(undefined),
      delayedUpdate: DelayedUpdateSchema.optional().catch(undefined),
      changelog: ChangelogSchema.nullable().optional().catch(undefined)
    })
    .safeParse(raw)
  if (!fields.success) {
    ctx.addIssue({ code: 'custom' })
    return z.NEVER
  }
  const {
    version,
    percent,
    message,
    messageCode,
    messageParams,
    installing,
    failurePhase,
    delayedUpdate,
    changelog
  } = fields.data
  const policy = {
    ...(raw.installOnQuit === true ? { installOnQuit: true as const } : {}),
    automaticDownload: Boolean(raw.automaticDownload),
    requiredByTeam: Boolean(raw.requiredByTeam || raw.requiredByOrca)
  }
  switch (raw.state) {
    case 'checking':
      return { state: 'checking' }
    case 'not-available':
      return {
        state: 'not-available',
        ...(fields.data.unsupportedSystemUpdate
          ? { unsupportedSystemUpdate: fields.data.unsupportedSystemUpdate }
          : {}),
        ...(delayedUpdate ? { delayedUpdate } : {})
      }
    case 'available':
      return version
        ? {
            ...policy,
            externallyManaged: Boolean(raw.externallyManaged),
            state: 'available',
            version,
            changelog: changelog ?? null
          }
        : { state: 'idle' }
    case 'downloading':
      return version
        ? {
            ...policy,
            state: 'downloading',
            version,
            transferred: fields.data.transferred,
            total: fields.data.total,
            bytesPerSecond: fields.data.bytesPerSecond,
            percent: percent ?? 0,
            ...(percent === undefined ? { progressUnknown: true } : {})
          }
        : { state: 'idle' }
    case 'downloaded':
      return version
        ? {
            ...policy,
            state: 'downloaded',
            version,
            ...(raw.automaticInstallHeld ? { automaticInstallHeld: true } : {}),
            ...(fields.data.teamRestart ? { teamRestart: fields.data.teamRestart } : {}),
            ...(installing ? { installing } : {})
          }
        : { state: 'idle' }
    case 'error':
      return {
        state: 'error',
        message: message ?? '',
        ...(fields.data.installBlock ? { installBlock: fields.data.installBlock } : {}),
        ...(raw.installOnQuit ? { installOnQuit: true } : {}),
        ...(raw.retryAction === 'install' ? { retryAction: 'install' } : {}),
        ...(raw.retryable === false ? { retryable: false } : {}),
        ...(messageCode ? { messageCode } : {}),
        ...(messageParams ? { messageParams } : {}),
        ...(failurePhase ? { failurePhase } : {}),
        ...(version ? { version } : {})
      }
    default:
      return { state: 'idle' }
  }
})

// Strings, not enums: a future install mode or reason reads as not automatic.
const SupportSchema = z
  .looseObject({ installMode: z.string(), automatic: z.boolean(), reason: z.string() })
  .transform((support): RemoteServerUpdateSupport => ({
    installMode:
      support.installMode === 'interactive' || support.installMode === 'supervised-headless-serve'
        ? support.installMode
        : 'unsupported-headless-serve',
    automatic: support.automatic,
    reason:
      support.reason === 'available' ||
      support.reason === 'manual-service-update-required' ||
      support.reason === 'unpackaged-build' ||
      support.reason === 'pinned-update-unsupported' ||
      support.reason === 'updates-disabled-by-policy' ||
      support.reason === 'disabled-by-host-policy'
        ? support.reason
        : 'updater-unavailable',
    ...(support.manualOnly === true ? { manualOnly: true as const } : {})
  }))

const SnapshotSchema = z
  .looseObject({
    appVersion: z.string(),
    runtimeId: z.string(),
    support: SupportSchema,
    status: StatusSchema,
    card: z
      .object({
        revision: z.string().uuid(),
        restartVersion: z.string().min(1).optional(),
        actions: z.array(z.enum(cardActions)),
        mode: z.enum(['auto', 'notify', 'off']),
        preferences: z
          .object({
            mode: z.enum(['editable', 'disabled', 'forced', 'minimum']),
            delayLocked: z.boolean()
          })
          .optional()
          .catch(undefined),
        delayDays: z.number(),
        dismissed: z.boolean(),
        impact: z
          .object({
            chats: z.number().int().nonnegative(),
            terminals: z.number().int().nonnegative()
          })
          .nullable()
      })
      .optional()
      .catch(undefined),
    pinnedVersion: z.string().optional().catch(undefined),
    pinnedVersionSupported: z.literal(true).optional().catch(undefined)
  })
  .transform((snapshot): RemoteServerUpdaterSnapshot => {
    const s = snapshot.status
    if (!snapshot.card && s.state === 'downloaded' && (s.automaticInstallHeld || s.teamRestart)) {
      return { ...snapshot, status: { ...s, automaticDownload: true } }
    }
    return snapshot
  })

const InstallSchema = z
  .looseObject({
    accepted: z.literal(true),
    fromVersion: z.string(),
    targetVersion: z.string(),
    runtimeId: z.string()
  })
  .transform((install): RemoteServerUpdateInstallResult => install)

const ImpactSchema = z
  .looseObject({
    chats: z.array(
      z.looseObject({
        sessionId: z.string(),
        agent: z.string().nullable().catch(null),
        worktreeId: z.string().nullable().catch(null),
        title: z.string().nullable().catch(null)
      })
    ),
    terminalPtyIds: z.array(z.string()),
    // Absent from hosts before plain SSH terminals were reported.
    plainSshTerminals: z
      .array(z.looseObject({ targetId: z.string(), label: z.string().nullable().catch(null) }))
      .optional()
      .catch(undefined)
  })
  .transform((impact): RemoteServerUpdateRestartImpact => impact)

function operation<Method extends RpcMethodName, Value>(method: Method, schema: z.ZodType<Value>) {
  return bindDeferredRpcOperation(
    defineRpcOperation({
      name: method,
      method,
      acceptance: 'require-result-or-throw-message',
      barrier: 'after-caller-barrier',
      read: rpcResultVariant(method, schema)
    })
  )
}

export const updaterStatusRead = operation('updater.getStatus', SnapshotSchema)
export const setPreference = operation('updater.setPreference', SnapshotSchema)
export const updaterCheck = operation('updater.check', SnapshotSchema)
export const updaterDownload = operation('updater.download', SnapshotSchema)
export const updaterInstall = operation('updater.install', InstallSchema)
export const updaterRestartImpactRead = operation('updater.restartImpact', ImpactSchema)
