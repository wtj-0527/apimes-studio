import { startSpan } from '../../observability/tracer'
import { authorizationBody, leaseBody } from './desktop-authorization-response'
import { AuthorizationUnavailable, type DesktopAuthority } from './desktop-authorization'
import { desktopFeature } from './desktop-link-features'
import { mainSessionFetch } from '../../network/main-session-fetch'
import { serverNow, ensureServerClock } from '../../network/server-clock'
import { randomUUID, createHash } from 'node:crypto'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { ElectronSecretStore } from '../../host/electron-secret-store'
import { readStoredTeamPolicySession } from '../../orca-profiles/cloud-session/profile-cloud-session-store'
import { sessionBelongsToProfile } from '../../orca-profiles/cloud-session/profile-cloud-session-identity'
import type { OrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  getActiveOrcaSessionAccount,
  getActiveOrcaSessionProfile,
  isActiveCloudFlagOn,
  isActiveCloudFlagOff
} from '../../orca-profiles/cloud-auth/active-team-capabilities'
import type { DesktopRoute, DesktopPairing } from '../../../shared/apimes/desktop-remote'

export function enabled() {
  return ['desktopRemoteV1', 'peerV1', 'relayV1'].every(isActiveCloudFlagOn)
}
export function digest(key: string) {
  return createHash('sha256').update(Buffer.from(key, 'base64url')).digest('base64url')
}
export type Grant = Pick<
  DesktopPairing,
  'grantId' | 'hostId' | 'deviceKey' | 'hostPublicKeyB64' | 'hostKey' | 'deviceId'
> & {
  reportedName?: string
  lastConnectedAt?: number
  lastRoute?: DesktopRoute
  name: string
  environmentId?: string
  pending?: boolean
}
type Local = {
  routes?: unknown
  secret: string
  grants: Grant[]
  inviteId?: string
  revocations: { claimId?: string; inviteId?: string }[]
}
export class DesktopApi {
  readonly publicKey: string
  private readonly key: Uint8Array
  constructor(
    readonly config: OrcaCloudAuthConfig,
    readonly root: string,
    readonly userId: string,
    readonly local: Local,
    private file: string,
    private vault: ElectronSecretStore
  ) {
    const keys = nacl.sign.keyPair.fromSecretKey(Buffer.from(local.secret, 'base64'))
    this.key = keys.secretKey
    this.publicKey = Buffer.from(keys.publicKey).toString('base64url')
  }
  static async open(config: OrcaCloudAuthConfig, root: string, userId: string) {
    const vault = new ElectronSecretStore()
    if (vault.describeSealing().kind !== 'os-keychain' || vault.mockKeychain()) {
      throw new Error('storage')
    }
    const file = join(
      root,
      `desktop-remote-${createHash('sha256').update(userId).digest('hex')}.bin`
    )
    const data = await readFile(file).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') {
        return null
      }
      throw error
    })
    const local: Local = data
      ? JSON.parse(vault.decryptString(data))
      : {
          secret: Buffer.from(nacl.sign.keyPair().secretKey).toString('base64'),
          grants: [],
          revocations: []
        }
    const api = new DesktopApi(config, root, userId, local, file, vault)
    if (!data) {
      await api.save()
    }
    return api
  }
  private writing = Promise.resolve()
  async save() {
    if (this.vault.describeSealing().kind !== 'os-keychain') {
      throw new Error('storage')
    }
    const cipher = this.vault.encryptString(JSON.stringify(this.local))
    if (!cipher.length) {
      throw new Error('storage')
    }
    const temp = `${this.file}.${randomUUID()}`
    const write = this.writing.then(async () => {
      await writeFile(temp, cipher, { flag: 'wx', mode: 0o600 })
      await rename(temp, this.file)
    })
    this.writing = write.catch(() => {})
    await write
  }
  sign = (input: Uint8Array) => nacl.sign.detached(input, this.key)
  current() {
    return getActiveOrcaSessionAccount() === this.userId && enabled()
  }
  readonly authority: DesktopAuthority = {
    disabled: () => this.current() && isActiveCloudFlagOff('desktopRenewV1'),
    blockedWatch: () => startSpan('desktop.authorization.watch_blocked', { kind: 'client' }).end(),
    enabled: () =>
      this.current() && desktopFeature('renew') && isActiveCloudFlagOn('desktopRenewV1'),
    request: (action, body, id, signal) => this.call(action, body, id, signal)
  }
  async call<T>(
    action: string,
    data: object,
    operationId: string = randomUUID(),
    signal?: AbortSignal
  ): Promise<T & { serverNow: number }> {
    await ensureServerClock(new URL(this.config.apiBaseUrl).origin)
    const profile = getActiveOrcaSessionProfile(this.root)
    const auth = profile?.cloud
      ? await readStoredTeamPolicySession(profile.id, this.root)
      : undefined
    if (
      !auth ||
      !profile?.cloud ||
      !sessionBelongsToProfile(auth, profile.cloud) ||
      profile.id !== getActiveOrcaSessionProfile(this.root)?.id ||
      !this.current()
    ) {
      throw new Error('invalid_token')
    }
    const payload = Buffer.from(
      JSON.stringify({
        ...data,
        userId: this.userId,
        version: 1,
        operationId,
        issuedAt: serverNow()
      })
    ).toString('base64url')
    const signature = Buffer.from(
      this.sign(Buffer.from(`apimes-desktop-v1\n${action}\n${payload}`))
    ).toString('base64url')
    const independent = action === 'renew' || action === 'watch'
    const response = await mainSessionFetch(
      new URL(`/v1/desktop-pairing/${action}`, this.config.apiBaseUrl),
      {
        method: 'POST',
        redirect: 'error',
        headers: {
          authorization: `Bearer ${auth.accessToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ payload, signature, publicKey: this.publicKey }),
        signal: signal ?? AbortSignal.timeout(14000)
      }
    ).catch((error: unknown) => {
      if (
        independent &&
        error instanceof Error &&
        (error.message === 'fetch failed' ||
          /^net::ERR_(INTERNET_DISCONNECTED|CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT)|ADDRESS_UNREACHABLE|NAME_NOT_RESOLVED|NETWORK_CHANGED|TIMED_OUT|PROXY_CONNECTION_FAILED)\b/.test(
            error.message
          ))
      ) {
        throw new AuthorizationUnavailable()
      }
      throw error
    })
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: each reader validates the fields its action returns.
    const result = (await (independent
      ? authorizationBody(response)
      : action === 'lease'
        ? leaseBody(response)
        : response.json())) as T & { serverNow: number; error?: string }
    if (!response.ok) {
      throw new Error(
        response.status >= 500 ? 'relay_unavailable' : (result.error ?? 'relay_unavailable')
      )
    }
    if (!this.current() || !Number.isSafeInteger(result.serverNow)) {
      throw new Error('invalid_token')
    }
    return result
  }
}
