import { runProcessSync } from '@orca/process-host'
import { resolvePinnedBunExecutable } from '../../../../config/scripts/tool-invocation/pinned-bun-executable.mjs'
import { fork } from 'node:child_process'
import { join } from 'node:path'
import type { PeerSocket } from '../../../shared/apimes/p2p/peer-socket'
import type { DesktopControl } from './desktop-control'
import { authenticate } from './desktop-client'

export async function selectLan(control: DesktopControl) {
  const { signaling } = await control.open()
  const h = await authenticate(control, signaling, [], true)
  const request = (message: object) =>
    new Promise<string>((resolve, reject) => {
      signaling.onmessage = ({ data }) => {
        const text = h.channel.openText(String(data))
        if (text) {
          resolve(text)
        }
      }
      signaling.onclose = () => reject(new Error('closed'))
      signaling.send(h.channel.sealText(JSON.stringify(message)))
    })
  await request({ method: 'addresses', resume: 1, probe: 1 })
  await request({ method: 'direct' })
  return { signaling, request, hello: h.helloText() }
}

export async function legacyController(socket: PeerSocket, key: string, signal: AbortSignal) {
  const child = fork(
    join(import.meta.dirname, 'desktop-replacement-controller.fixture.ts'),
    [key],
    {
      execPath:
        resolvePinnedBunExecutable(join(import.meta.dirname, '../../../..'), runProcessSync) ??
        'bun',
      execArgv: [],
      windowsHide: true
    }
  )
  try {
    return await new Promise<unknown>((resolve, reject) => {
      child.once('error', reject)
      child.once('exit', () => reject(new Error('controller exited')))
      signal.addEventListener('abort', () => reject(new Error('host closed')), { once: true })
      socket.onmessage = ({ data }) => child.send(data)
      child.on('message', (frame) => {
        if (typeof frame === 'string') {
          socket.send(frame)
        } else {
          resolve(frame)
        }
      })
    })
  } finally {
    child.kill()
  }
}

export async function openLegacy(client: DesktopControl, socket: PeerSocket, signal: boolean) {
  const h = await authenticate(client, socket, [], signal)
  return (request: object) =>
    new Promise<unknown>((resolve, reject) => {
      socket.onmessage = (e) => resolve(JSON.parse(h.channel.openText(String(e.data))!))
      socket.onclose = () => reject(new Error('closed'))
      socket.send(h.channel.sealText(JSON.stringify(request)))
    })
}

export async function abandonedHello(socket: PeerSocket, hello: string) {
  await new Promise<void>((resolve, reject) => {
    socket.onmessage = ({ data }) => {
      if (JSON.parse(String(data)).type === 'e2ee_ready') {
        resolve()
      }
    }
    socket.onclose = () => reject(new Error('closed'))
    const candidate = {
      ...JSON.parse(hello),
      clientNonceB64: Buffer.alloc(32, 8).toString('base64')
    }
    socket.send(JSON.stringify(candidate))
    socket.send(JSON.stringify(candidate))
  })
}
