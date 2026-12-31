import { useState } from 'react'
import type { HostProfile } from '../host-catalog/host-profile'

/** The computer whose sheet is open; none for good once the sign-in that brought it is over. */
export function useSheetHost(hosts: readonly HostProfile[]) {
  const [host, setHost] = useState<HostProfile | null>(null)
  if (
    host?.openedBy &&
    !hosts.some((one) => one.id === host.id && one.openedBy === host.openedBy)
  ) {
    setHost(null)
  }
  return [host, setHost] as const
}
