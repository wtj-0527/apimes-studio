import { useRef, useState } from 'react'
import type { Translate } from '../../i18n/mobile-i18n'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { resolveHostDisplay } from '../../../../src/shared/execution-host/host-display-resolution'
import { connectedRouteLabel } from '../../components/host-connection/route-status-label'
import type { MobileConnectionPath } from '../../transport/connection/stable-logical-rpc-client'
import type { HostProfile } from '../host-profile'

type HostPaths = Readonly<Record<string, { path: MobileConnectionPath }>>

export function hostPickerOptions(
  t: Translate,
  hosts: readonly HostProfile[],
  connections?: HostPaths
) {
  const entries = hosts.map((host) => {
    const display = resolveHostDisplay({
      name: host.name,
      platform: host.lastKnownHostPlatform,
      machine: host.lastKnownHostMachine,
      machineName: host.lastKnownMachineName
    })
    const detail = display.machineLine ?? display.descriptorLine
    return { host, detail }
  })
  return entries.map((entry) => {
    const { host, detail } = entry
    const peers = entries.filter((other) => other.host.name === host.name)
    const same = peers.filter((other) => other.detail === detail)
    const suffix = same.length > 1 ? `#${same.indexOf(entry) + 1}` : null
    const path = connections?.[host.id]?.path
    const subtitle = [
      connections && connectedRouteLabel(path, t),
      peers.length > 1 && detail,
      suffix
    ]
      .filter(Boolean)
      .join(' · ')
    return { value: host.id, label: host.name, subtitle, wrapTitle: true, subtitleLines: 0 }
  })
}

/** Runs an action on the only offered host, or on the one picked when several are offered. */
export function useConnectedHostPicker(connectedHosts: HostProfile[], connections: HostPaths) {
  const t = useMobileTranslation()
  const [offer, setOffer] = useState<{ hostIds: readonly string[]; open: boolean }>({
    hostIds: [],
    open: false
  })
  const pendingRef = useRef<{ action: (hostId: string) => void; hostId?: string } | null>(null)
  const offeredHosts = connectedHosts.filter((host) => offer.hostIds.includes(host.id))
  const visible = offer.open && offeredHosts.length === offer.hostIds.length
  if (offer.open && !visible) {
    setOffer({ ...offer, open: false })
  }

  function pickHost(action: (hostId: string) => void, hosts: HostProfile[] = connectedHosts) {
    if (hosts.length === 1) {
      action(hosts[0].id)
      return
    }
    if (hosts.length > 1) {
      pendingRef.current = { action }
      setOffer({ hostIds: hosts.map((host) => host.id), open: true })
    }
  }

  function close() {
    setOffer((previous) => ({ ...previous, open: false }))
  }

  function onSelect(hostId: string) {
    if (pendingRef.current) {
      pendingRef.current = { ...pendingRef.current, hostId }
    }
    close()
  }

  function onAfterClose() {
    close()
    const pending = pendingRef.current
    pendingRef.current = null
    const hostId = pending?.hostId
    if (pending && hostId && connectedHosts.some((host) => host.id === hostId)) {
      pending.action(hostId)
    }
  }

  return {
    pickHost,
    pickerProps: {
      visible,
      options: hostPickerOptions(t, offeredHosts, connections),
      selected: '',
      onSelect,
      onClose: close,
      onAfterClose
    }
  }
}
