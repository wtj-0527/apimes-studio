// A teammate's computer asks the shared agent's host for its phone's key through the real dispatcher:
// the share allowlist admits it, the phone's key is a child of that computer's row, and Orca Cloud holds
// the phone's credential before the answer. A phone's own key can't ask, and ending it leaves the cloud.
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import nacl from 'tweetnacl'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot } from '../../../../shared/bot-types'
import type { ConnectorCloud } from '../../../connector-cloud/connector-cloud'
import { OrcaRuntimeService } from '../../orca-runtime'
import type { BotShareDevice } from './pairing/bot-share-device-store'
import { OrcaRuntimeRpcServer } from './runtime-rpc'
import { BotShareProvisionedPhone } from '../../../../shared/bots/sharing/bot-share-phone'
import { BotSharePhoneCredentialOutbox } from '../../../bots/team-share/bot-share-phone-credentials'
import { BOTS_SHARE_WORKSPACES_CAPABILITY } from '#shared/bot-runtime-capabilities'
import * as secureWrite from '../../../../shared/secure-storage/secure-file-async-write'
import { withTeamSharingOn } from '../../../bots/team-share/team-sharing-switch.test-fixture'

withTeamSharingOn()

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const HASH = 'h'.repeat(43)

class PhoneShareServer extends OrcaRuntimeRpcServer {
  callAs(device: BotShareDevice, method: string, params: unknown): Promise<unknown> {
    return this.parts.shareRequests.callAs(device, method, params)
  }

  /** A call on a share device's own signed-in socket, past the transport. */
  async callOnSocket(device: BotShareDevice, method: string, params: unknown) {
    const replies: unknown[] = []
    await this.parts.shareRequests.dispatch(
      { id: randomUUID(), authToken: '', method, params },
      '',
      (reply) => void replies.push(JSON.parse(reply)),
      () => true,
      undefined,
      // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: a share request reads only these of its socket.
      {
        connectionId: `socket-${device.deviceId}`,
        device: { deviceId: device.deviceId },
        transport: { transport: 'direct' },
        clientCapabilities: [BOTS_SHARE_WORKSPACES_CAPABILITY]
      } as never,
      { botId: device.botId, accountId: device.accountId }
    )
    return replies[0]
  }

  /** A call from a phone paired to this computer, directly or through another computer. */
  callAsPhone(deviceId: string, delegated: boolean, method: string, params: unknown) {
    return this.parts.dispatcher.dispatch(
      { id: randomUUID(), authToken: '', method, params },
      {
        pairedDeviceId: deviceId,
        clientId: deviceId,
        clientKind: 'mobile',
        callerScope: { kind: 'mobile', delegated }
      }
    )
  }
}

let userDataPath: string
let server: PhoneShareServer
let cloudCalls: { path: string; body: unknown; method?: string }[]
let cloudAnswers: boolean
let bot: Pick<Bot, 'id' | 'shares'>
// Invites minted at a fixed time, an hour past which nothing in a test reads them.
const INVITE_EXPIRES_AT = 4_000_000_000_000

async function fakeCloudCall(
  path: string,
  body: unknown,
  _schema: unknown,
  options?: { method?: string }
) {
  cloudCalls.push({ path, body, method: options?.method })
  return cloudAnswers
    ? { ok: true, value: undefined }
    : { ok: false, status: 503, error: null, retryAfterMs: null }
}

beforeEach(async () => {
  userDataPath = mkdtempSync(join(tmpdir(), 'orca-share-phone-'))
  const runtime = new OrcaRuntimeService()
  bot = {
    id: 'bot-1',
    shares: [
      {
        kind: 'account',
        shareId: 'share-alice',
        accountId: 'acct-alice',
        name: 'Alice',
        email: 'alice@example.com',
        addedAt: 1
      }
    ]
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the share checks read only a bot's id and shares.
  vi.spyOn(runtime.parts.bots.records, 'list').mockImplementation(() => [bot] as unknown as Bot[])
  cloudCalls = []
  cloudAnswers = true
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the credential calls use only call.
  vi.spyOn(runtime.parts.bots, 'getConnectorCloud').mockReturnValue({
    call: fakeCloudCall
  } as unknown as ConnectorCloud)
  server = new PhoneShareServer({ runtime, userDataPath, enableWebSocket: true, wsPort: 0 })
  await server.start()
  let invites = 0
  server.setMobileRelayPairingProvider({
    createPairingRelay: async (relayDeviceId) => {
      invites += 1
      return {
        relay: {
          v: 1,
          directorUrl: 'https://director.example',
          cellUrl: 'https://cell.example',
          assignmentEpoch: 1,
          relayHostId: 'AbCdEf0123_-xyZ9',
          inviteToken: `invite-${invites}`.padEnd(43, 'x'),
          inviteExpiresAt: INVITE_EXPIRES_AT,
          e2eeFraming: 2
        },
        binding: {
          relayHostId: 'AbCdEf0123_-xyZ9',
          relayDeviceId,
          ownerIdentityKey: 'owner',
          inviteExpiresAt: INVITE_EXPIRES_AT
        }
      }
    },
    onDeviceRevokeQueued: () => {},
    getEndpoints: async () => {
      throw new Error('unused')
    },
    provisionRelay: async () => {
      throw new Error('unused')
    }
  })
})

afterEach(async () => {
  await server.stop()
  rmSync(userDataPath, { recursive: true, force: true })
})

async function teammateComputer(): Promise<BotShareDevice> {
  return await server.getBotShareDevices()!.add({
    botId: 'bot-1',
    accountId: 'acct-alice',
    scope: 'runtime',
    devicePublicKeyB64: b64(nacl.sign.keyPair().publicKey)
  })
}

async function provision(device: BotShareDevice, params: unknown) {
  return BotShareProvisionedPhone.parse(
    await server.callAs(device, 'botShare.provisionPhone', params)
  )
}

function phoneAsk() {
  const device = nacl.sign.keyPair()
  const seal = nacl.box.keyPair()
  return {
    seal,
    params: {
      devicePublicKey: b64(device.publicKey),
      sealKey: b64(seal.publicKey),
      credentialHash: HASH
    }
  }
}

describe('a teammate’s phone key', () => {
  it('is refused to a phone’s own key, and leaves no row when Orca Cloud took no credential', async () => {
    const computer = await teammateComputer()
    const first = await provision(computer, phoneAsk().params)
    const phone = server.getBotShareDevices()!.get(first.deviceId)!
    await expect(
      server.callAs(phone, 'botShare.provisionPhone', phoneAsk().params)
    ).rejects.toThrow()

    cloudAnswers = false
    await expect(
      server.callAs(computer, 'botShare.provisionPhone', phoneAsk().params)
    ).rejects.toThrow()
    expect(
      server
        .getBotShareDevices()!
        .list()
        .map((row) => row.deviceId)
    ).toEqual([computer.deviceId, phone.deviceId])
  })
})

describe('a teammate’s computer', () => {
  it('names its computer on its messages, never who it is, and gets no other power of a pairing', async () => {
    const computer = await teammateComputer()
    const dispatched = vi.spyOn(server['parts'].dispatcher, 'dispatchStreamingObjects')
    expect(
      await server.callOnSocket(computer, 'host.declareAccount', {
        account: { id: 'acct-owner', name: 'Owner', computer: 'Alice’s Mac' }
      })
    ).toMatchObject({ ok: true })
    const self = dispatched.mock.calls[0]![2]?.deviceSelf
    expect(server.pairedDeviceTypist(computer.deviceId, self?.orcaAccount())).toEqual({
      id: 'acct-alice',
      name: 'Alice',
      computer: 'Alice’s Mac'
    })
    expect(self?.registerDeviceKey).toBeUndefined()
    expect(self?.exchangePairingTicket).toBeUndefined()
    for (const method of ['pairing.registerDeviceKey', 'pairing.exchangeTicket']) {
      expect(await server.callOnSocket(computer, method, {})).toMatchObject({ ok: false })
    }
  })
})

describe('a phone the share is gone for', () => {
  it('is refused at sign-in along with its computer, by the same share check', async () => {
    const computer = await teammateComputer()
    const { deviceId } = await provision(computer, phoneAsk().params)
    const devices = server.getBotShareDevices()!
    expect(devices.lookupDeviceKey(deviceId).kind).toBe('found')
    bot = { ...bot, shares: [] }
    expect(devices.lookupDeviceKey(deviceId).kind).toBe('refused')
    expect(devices.lookupDeviceKey(computer.deviceId).kind).toBe('refused')
  })
})

describe('the phone credential outbox', () => {
  it('keeps a removal Orca Cloud refused, and one whose write failed, until a later drain takes it', async () => {
    let answers = false
    const deletes: string[] = []
    const cloud = {
      call: async (path: string) => {
        deletes.push(path)
        return answers
          ? { ok: true as const, value: undefined }
          : { ok: false as const, status: 503, error: null, retryAfterMs: null }
      }
    }
    const outbox = new BotSharePhoneCredentialOutbox(userDataPath, () => cloud)
    const phoneA = { botId: 'bot-1', shareId: 'share-alice', deviceId: 'phone-a' }
    const phoneB = { ...phoneA, deviceId: 'phone-b' }
    await outbox.remove(phoneA)
    await outbox.drain()
    expect(outbox.pending()).toEqual([phoneA])

    // A write that fails leaves the outbox as the disk has it; the retry writes it.
    const write = vi
      .spyOn(secureWrite, 'writeSecureFileAsync')
      .mockRejectedValueOnce(new Error('disk full'))
    await expect(outbox.remove(phoneB)).rejects.toThrow('disk full')
    expect(outbox.pending()).toEqual([phoneA])
    write.mockRestore()
    await outbox.remove(phoneB)
    outbox.stop()

    // Read back after a restart, and drained once Orca Cloud takes them.
    const restarted = new BotSharePhoneCredentialOutbox(userDataPath, () => cloud)
    answers = true
    await restarted.drain()
    restarted.stop()
    expect(restarted.pending()).toEqual([])
    expect(deletes.slice(-2)).toEqual([
      '/v1/connector/bots/bot-1/shares/share-alice/devices/phone-a',
      '/v1/connector/bots/bot-1/shares/share-alice/devices/phone-b'
    ])
  })

  it('sends no removal for a device let in again, and lets it in only after one on its way ends', async () => {
    const deletes: string[] = []
    let sent = () => {}
    const cloud = {
      call: async (path: string) => {
        deletes.push(path.split('/').at(-1) ?? '')
        await new Promise<void>((resolve) => (sent = resolve))
        return { ok: true as const, value: undefined }
      }
    }
    let on = false
    const outbox = new BotSharePhoneCredentialOutbox(
      userDataPath,
      () => cloud,
      () => on
    )
    const first = { botId: 'bot-1', shareId: 'share-alice', deviceId: 'first' }
    const second = { ...first, deviceId: 'second' }
    await outbox.remove(first)
    await outbox.remove(second)
    await outbox.drain()
    on = true
    const draining = outbox.drain()
    await vi.waitFor(() => expect(deletes).toEqual(['first']))

    await outbox.keep(second)
    let letIn = false
    const keeping = outbox.keep(first).then(() => (letIn = true))
    // Asked later and with nothing on its way, so it ends after `keeping` would have.
    await outbox.keep(second)
    expect(outbox.pending()).toEqual([])
    expect(letIn).toBe(false)
    sent()
    await Promise.all([keeping, draining])
    outbox.stop()
    expect(deletes).toEqual(['first'])
  })
})
