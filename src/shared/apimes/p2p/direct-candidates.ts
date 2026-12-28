// Tailscale's ranges, also seen from a phone, which can't name its interfaces.
const isOverlay = (address: string) =>
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(address) || /^fd7a:115c:a1e0:/i.test(address)

/**
 * A description without the addresses of VPNs and virtual networks: a teammate may learn where this
 * device is reached, not what private networks it is on.
 */
export function withoutVirtualCandidates(
  sdp: string,
  virtual: ReadonlySet<string> = new Set()
): string {
  const lines = sdp.split(/\r?\n/)
  const kept = lines.flatMap((line) => {
    // The default address repeats one of the candidates, maybe one dropped here.
    if (line.startsWith('c=')) {
      return ['c=IN IP4 0.0.0.0']
    }
    if (!line.startsWith('a=candidate:')) {
      return [line]
    }
    const fields = line.split(' ')
    const address = fields[4]?.toLowerCase() ?? ''
    const type = fields[fields.indexOf('typ') + 1]
    const related = fields[fields.indexOf('raddr') + 1]?.toLowerCase() ?? ''
    // A public address in 100.64/10 is a carrier's, so only this device's own are overlay ones.
    if (virtual.has(address) || (type === 'host' && isOverlay(address))) {
      return []
    }
    if (type !== 'host' && (virtual.has(related) || isOverlay(related))) {
      return []
    }
    return [line.replace(/ raddr \S+ rport \d+/, ' raddr 0.0.0.0 rport 9')]
  })
  return kept.join('\r\n')
}
