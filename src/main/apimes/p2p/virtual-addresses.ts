import { networkInterfaces } from 'node:os'

const VIRTUAL =
  /^(lo\d*$|loopback|utun|tun|tap|wg|ppp|ipsec|zt|tailscale|nordlynx|proton|docker|br-|bridge|virbr|veth|vmnet|vnic|vboxnet|feth|cni|flannel|podman|lxc|lxd)|vEthernet|VPN|Tailscale|ZeroTier|WireGuard|Wintun|OpenVPN|TAP-|VMware|VirtualBox|Hyper-V|Parallels/i

/** This computer's addresses on VPNs, containers and virtual machines. */
export function virtualAddresses(interfaces = networkInterfaces()): Set<string> {
  return new Set(
    Object.entries(interfaces).flatMap(([name, addresses]) =>
      VIRTUAL.test(name) ? (addresses ?? []).map(({ address }) => address.toLowerCase()) : []
    )
  )
}
