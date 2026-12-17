import { afterEach, expect, it } from 'vitest'
import { createStableLogicalRpcClient } from './stable-logical-rpc-client'
import { FakeSession } from './mobile-endpoint-supervisor-test-fakes'
import { configureDownloads, downloads, readWithPeer, stop } from './peer-download'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from '@noble/hashes/utils'

afterEach(() => configureDownloads(null))
const success = (result: unknown) => ({ id: 'a', ok: true as const, result })
it.each(['disconnect', 'corruption'])('keeps verified prefix after %s', async (mode) => {
  const client = createStableLogicalRpcClient(new FakeSession('connected'), 'relay')
  configureDownloads(() => 'test')
  const offsets: number[] = []
  const output: string[] = []
  for (const offset of [0, 1, 2]) {
    const reply = await readWithPeer(
      client,
      'files.readChunk',
      { offset, length: 1 },
      undefined,
      async (request) => {
        if (request && typeof request === 'object' && 'peerRange' in request) {
          const peer = downloads()[0]!
          if (offset === 2 && mode === 'disconnect') {
            stop(peer)
          } else {
            peer.pending.get(offset)?.('Yg==')
          }
          return success({ bytesRead: 1, peerDigest: bytesToHex(sha256(offset === 1 ? 'b' : 'c')) })
        }
        offsets.push(offset)
        return success({ contentBase64: offset === 0 ? 'YQ==' : 'Yw==' })
      }
    )
    if (offset === 0) {
      downloads()[0]!.ready = true
    }
    if (
      reply.ok &&
      reply.result &&
      typeof reply.result === 'object' &&
      'contentBase64' in reply.result &&
      typeof reply.result.contentBase64 === 'string'
    ) {
      output.push(atob(reply.result.contentBase64))
    }
  }
  expect(offsets).toEqual([0, 2])
  expect(bytesToHex(sha256(output.join('')))).toBe(
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  )
  client.close()
})
it('never starts ICE without consent or on a direct route and leaves legacy ranges intact', async () => {
  for (const path of ['relay', 'lan', 'tailscale'] as const) {
    const client = createStableLogicalRpcClient(new FakeSession('connected'), path)
    const request = { offset: 0, length: 1 }
    if (path !== 'relay') {
      configureDownloads(() => 'test')
    }
    expect(
      await readWithPeer(
        client,
        'agentSessionAttachment.readTextChunk',
        request,
        undefined,
        async (params) => success(params)
      )
    ).toEqual(success(request))
    expect(downloads()).toHaveLength(0)
    client.close()
  }
})

it('never retries an authorization failure or accepts bytes changed on relay retry', async () => {
  for (const revoked of [true, false]) {
    const client = createStableLogicalRpcClient(new FakeSession('connected'), 'relay')
    configureDownloads(() => 'test')
    const read = (fn: Parameters<typeof readWithPeer>[4]) =>
      readWithPeer(
        client,
        'files.readTerminalArtifactChunk',
        { offset: 1, length: 1 },
        undefined,
        fn
      )
    await read(async () => success({}))
    const peer = downloads()[0]!
    peer.ready = true
    const denied = { ok: false as const, id: 'a', error: { code: 'denied', message: 'revoked' } }
    const result = read(async (params) => {
      if (params && typeof params === 'object' && 'peerRange' in params) {
        if (revoked) {
          return denied
        }
        stop(peer)
        return success({ bytesRead: 1, peerDigest: bytesToHex(sha256('a')) })
      }
      return success({ bytesRead: 1, contentBase64: 'Yg==' })
    })
    if (revoked) {
      await expect(result).resolves.toEqual(denied)
    } else {
      await expect(result).rejects.toThrow('File changed')
    }
    client.close()
  }
})
