import { expect, it } from 'vitest'
import { PeerSocket } from './peer-socket'

it('keeps binary and text framed separately and closes only the peer with invalid credit', () => {
  const inbox: unknown[] = []
  const codec = {
    encode: (bytes: Uint8Array) => Buffer.from(bytes).toString('base64'),
    decode: (value: string) => Buffer.from(value, 'base64'),
    dispose: () => {}
  }
  const receiver = new PeerSocket({ ...codec, write: () => {} })
  receiver.onmessage = ({ data }) => inbox.push(data)
  const sender = new PeerSocket({ ...codec, write: (frame) => receiver.receive(frame) })
  sender.receive('ready')
  receiver.receive('ready')
  sender.send('ack:3')
  sender.send(Uint8Array.of(0, 255, 42))
  expect(inbox).toEqual(['ack:3', Buffer.from([0, 255, 42])])
  expect(sender.bufferedAmount).toBe(11)
  sender.receive('ack:6')
  expect(sender.bufferedAmount).toBe(5)
  sender.receive('ack:6')
  expect(sender.readyState).toBe(3)
  expect(receiver.readyState).toBe(1)
})
