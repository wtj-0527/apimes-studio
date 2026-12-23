import { randomUUID, createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { ElectronSecretStore } from '../../host/electron-secret-store'
import { readRelayAuthContext } from '../../runtime/mobile-cloud-relay/authentication/relay-auth-context'
import type { OrcaCloudAuthConfig } from '../../orca-profiles/cloud-auth/profile-cloud-auth-config'
import {
  getActiveOrcaSessionAccount,
  isActiveCloudFlagOn
} from '../../orca-profiles/cloud-auth/active-team-capabilities'
import type { DesktopPairing } from '../../../shared/apimes/desktop-remote'

export function enabled() {
  return ['desktopRemoteV1', 'peerV1', 'relayV1'].every(isActiveCloudFlagOn)
}
export function digest(key: string) {
  return createHash('sha256').update(Buffer.from(key, 'base64url')).digest('base64url')
}
export type Grant = Pick<
  DesktopPairing,
  'grantId' | 'hostId' | 'deviceKey' | 'hostPublicKeyB64' | 'hostKey' | 'deviceId'
> & { name: string; environmentId?: string }
type Local = {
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
  static open(config: OrcaCloudAuthConfig, root: string, userId: string) {
    const vault = new ElectronSecretStore()
    if (vault.describeSealing().kind !== 'os-keychain' || vault.mockKeychain()) {
      throw new Error('storage')
    }
    const file = join(
      root,
      `desktop-remote-${createHash('sha256').update(userId).digest('hex')}.bin`
    )
    const exists = existsSync(file)
    const local: Local = exists
      ? JSON.parse(vault.decryptString(readFileSync(file)))
      : {
          secret: Buffer.from(nacl.sign.keyPair().secretKey).toString('base64'),
          grants: [],
          revocations: []
        }
    const api = new DesktopApi(config, root, userId, local, file, vault)
    if (!exists) {
      api.save()
    }
    return api
  }
  save() {
    if (this.vault.describeSealing().kind !== 'os-keychain') {
      throw new Error('storage')
    }
    const cipher = this.vault.encryptString(JSON.stringify(this.local))
    if (!cipher.length) {
      throw new Error('storage')
    }
    const temp = `${this.file}.${randomUUID()}`
    writeFileSync(temp, cipher, { flag: 'wx', mode: 0o600 })
    renameSync(temp, this.file)
  }
  sign = (input: Uint8Array) => nacl.sign.detached(input, this.key)
  current() {
    return getActiveOrcaSessionAccount() === this.userId && enabled()
  }
  async call<T>(
    action: string,
    data: object,
    operationId: string = randomUUID()
  ): Promise<T & { serverNow: number }> {
    const auth = await readRelayAuthContext(this.config, this.root)
    if (!auth || auth.identity.userId !== this.userId || !this.current()) {
      throw new Error('invalid_token')
    }
    const payload = Buffer.from(
      JSON.stringify({
        ...data,
        userId: this.userId,
        version: 1,
        operationId,
        issuedAt: Date.now()
      })
    ).toString('base64url')
    const signature = Buffer.from(
      this.sign(Buffer.from(`apimes-desktop-v1\n${action}\n${payload}`))
    ).toString('base64url')
    const response = await fetch(new URL(`/v1/desktop-pairing/${action}`, this.config.apiBaseUrl), {
      method: 'POST',
      redirect: 'error',
      headers: { authorization: `Bearer ${auth.accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ payload, signature, publicKey: this.publicKey }),
      signal: AbortSignal.timeout(14000)
    })
    const result = (await response.json()) as T & { serverNow: number; error?: string }
    if (!response.ok) {
      throw new Error(result.error ?? 'relay_unavailable')
    }
    if (!this.current() || !Number.isSafeInteger(result.serverNow)) {
      throw new Error('invalid_token')
    }
    return result
  }
}
