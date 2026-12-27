import { networkInterfaces } from 'node:os'

const same = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((x) => b.has(x))

// Tunnels (VPN, TUN proxies) have no hardware address. Temporary IPv6 addresses rotate, so only
// their network counts.
export function localNetworks(interfaces = networkInterfaces()) {
  const found = new Set<string>()
  for (const item of Object.values(interfaces).flatMap((list) => list ?? [])) {
    if (item.internal || item.mac === '00:00:00:00:00:00') {
      continue
    }
    if (item.family === 'IPv4' && !item.address.startsWith('169.254.')) {
      found.add(item.address)
    } else if (item.family === 'IPv6' && /^[23]/.test(item.address)) {
      found.add(new URL(`http://[${item.address}]`).hostname.slice(1).split(':', 4).join(':'))
    }
  }
  return found
}

export class NetworkWatch {
  private seen?: Set<string>
  private relied = new Set<string>()
  // `moved`: an address that links may be using went away. While none is left there is nobody to
  // ask, so that waits for the next address; the same one coming back moved nothing.
  check(now = localNetworks()): 'moved' | 'changed' | 'offline' | undefined {
    const before = this.seen
    this.seen = now
    if (!before) {
      this.relied = now
      return undefined
    }
    if (same(before, now)) {
      return undefined
    }
    if (!now.size) {
      return 'offline'
    }
    const moved = [...this.relied].some((address) => !now.has(address))
    this.relied = now
    return moved ? 'moved' : 'changed'
  }
}
