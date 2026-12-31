import { useQueryClient } from '@tanstack/react-query'
import { useGlobalSearchParams, useRouter, usePathname } from 'expo-router'
import { useEffect, useRef } from 'react'
import {
  removeHostAndCloseClient,
  forgetPairingAndCloseClient
} from '../../host-catalog/host-removal-lifecycle'
import { leaveHostRoute } from '../../host-route-exit'
import { useForgetHostClient } from '../../transport/connection/host-client-hooks'
import { computersServiceUrl } from '../sign-in-service-url'
import { phoneComputers } from './phone-computers'
import { useRpcClientContext } from '../../transport/connection/client-context'
import { getLastBackgroundResumeAt } from '../../transport/connection/socket-deadline-clock'
import { followRefusedComputers } from './refused-computers'

// Nothing to follow while sign-in is off.
const useShownPage: () => { hostId?: string } = computersServiceUrl
  ? useGlobalSearchParams
  : () => ({})

/** Takes off the phone what sign-ins that are over have left there, and pairings that computers no
 *  longer take. Draws nothing. */
export function PhoneComputersUpkeep() {
  const queryClient = useQueryClient()
  const forgetHostClient = useForgetHostClient()
  const router = useRouter()
  const shown = useRef<string | undefined>(undefined)
  const { hostId: shownHostId } = useShownPage()
  useEffect(() => {
    shown.current = shownHostId
  }, [shownHostId])
  useEffect(
    () =>
      phoneComputers.start(
        (hostId) => {
          if (shown.current === hostId) {
            leaveHostRoute(router)
          }
          // The computer is told over its connection, which then closes even if the removal fails.
          return removeHostAndCloseClient(hostId, forgetHostClient, queryClient).finally(() =>
            forgetHostClient(hostId)
          )
        },
        (hostId) => forgetPairingAndCloseClient(hostId, forgetHostClient, queryClient),
        (hostId) =>
          removeHostAndCloseClient(hostId, forgetHostClient, queryClient, { keepDrafts: true })
      ),
    [forgetHostClient, queryClient, router]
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
