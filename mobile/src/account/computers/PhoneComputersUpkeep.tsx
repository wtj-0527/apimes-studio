import { useQueryClient } from '@tanstack/react-query'
import { usePathname } from 'expo-router'
import { useEffect, useRef } from 'react'
import {
  forgetPairingAndCloseClient,
  removeHostAndCloseClient
} from '../../host-catalog/host-removal-lifecycle'
import { useRpcClientContext } from '../../transport/connection/client-context'
import { useForgetHostClient } from '../../transport/connection/host-client-hooks'
import { getLastBackgroundResumeAt } from '../../transport/connection/socket-deadline-clock'
import { phoneComputers } from './phone-computers'
import { followRefusedComputers } from './refused-computers'

/** Takes off the phone what sign-ins that are over have left there, and pairings that computers no
 *  longer take. Draws nothing. */
export function PhoneComputersUpkeep() {
  const queryClient = useQueryClient()
  const forgetHostClient = useForgetHostClient()
  useEffect(
    () =>
      phoneComputers.start(
        (hostId) =>
          // The computer is told over its connection, which then closes even if the removal fails.
          removeHostAndCloseClient(hostId, forgetHostClient, queryClient).finally(() =>
            forgetHostClient(hostId)
          ),
        (hostId) => forgetPairingAndCloseClient(hostId, forgetHostClient, queryClient),
        (hostId) =>
          removeHostAndCloseClient(hostId, forgetHostClient, queryClient, { keepDrafts: true })
      ),
    [forgetHostClient, queryClient]
  )
  const connections = useRpcClientContext()
  const pathname = usePathname()
  const shownPath = useRef(pathname)
  const refused = useRef<ReturnType<typeof followRefusedComputers> | null>(null)
  useEffect(() => {
    const following = followRefusedComputers({
      connections,
      forget: phoneComputers.forgetRefused,
      isInUse: (hostId) => `${shownPath.current}/`.startsWith(`/h/${hostId}/`),
      resumedAt: getLastBackgroundResumeAt
    })
    refused.current = following
    return following.stop
  }, [connections])
  useEffect(() => {
    shownPath.current = pathname
    refused.current?.check()
  }, [pathname])
  return null
}
