import type { WebSocket } from 'ws'
import { socketCarrier } from '../../../src/main/apimes/desktop-remote/desktop-carrier.ts'
import type { Carrier } from '../../../src/main/apimes/desktop-remote/desktop-path.ts'

// The product's carriers over the links of one endpoint. A rebind shares its link with the carrier
// it replaces, so each frame starts with the number of its own carrier.
export function carriers(relay: WebSocket) {
  const peers = new Map<string, Carrier>()
  const numbered = new Map<string, Carrier>()
  const links = new Map()
  let last = 0
  function register(name, link = links.get(name), number = String(++last)) {
    links.set(name, link)
    const carrier = socketCarrier(
      name,
      `${name}-fixture`,
      link,
      (body) => link.send(number + body),
      () => false
    )
    // Moving to another route must not close a link that the scenario returns to.
    peers.set(name, { ...carrier, close: () => {} })
    numbered.set(name + number, peers.get(name))
  }
  function arrive(name, raw: string, receive: (carrier: Carrier, body: string) => void) {
    const start = raw.indexOf('{')
    const number = raw.slice(0, start)
    const body = raw.slice(start)
    if (JSON.parse(body).type === 'bind') {
      register(name, undefined, number)
    }
    receive(numbered.get(name + number), body)
  }
  register('relay', {
    get readyState() {
      return relay.readyState
    },
    get bufferedAmount() {
      return relay.bufferedAmount
    },
    send: (body) => relay.send(JSON.stringify({ data: body }))
  })
  return { peers, register, arrive }
}
