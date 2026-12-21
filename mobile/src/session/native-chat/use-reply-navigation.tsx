import { ReplyJumpContext } from './composer/quotes/native-chat-reply-quote'
import { TransientToast, useTransientToast } from '../../components/feedback/TransientToast'
import type { MobileSessionItemNavigation } from '../mobile-session-item-target'
import { useState, useCallback, type ReactNode } from 'react'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
export function useReplyNavigation(
  sendSurfaceId: string,
  sessionId: string | null,
  routeNavigation?: MobileSessionItemNavigation | null
) {
  const t = useMobileTranslation()
  const { message: missingMessage, showToast } = useTransientToast()
  const [jump, setJump] = useState<(MobileSessionItemNavigation & { scope: string }) | null>(null)
  const jumpToReply = useCallback(
    (itemId: string) => {
      const target = { sessionId: sessionId ?? sendSurfaceId, itemId }
      setJump({
        scope: sendSurfaceId,
        target,
        complete(outcome) {
          setJump((current) => (current?.target === target ? null : current))
          if (outcome === 'missing') {
            showToast(
              t('session.nativeChatView.linkedMessageMissing', 'Couldn’t find that message.')
            )
          }
        }
      })
    },
    [sendSurfaceId, sessionId, showToast, t]
  )
  const itemNavigation =
    routeNavigation ??
    (jump?.scope === sendSurfaceId && jump.target.sessionId === (sessionId ?? sendSurfaceId)
      ? jump
      : null)
  return {
    itemNavigation,
    wrap: (body: ReactNode) => (
      <ReplyJumpContext value={jumpToReply}>
        {body}
        <TransientToast message={missingMessage} bottomInset={0} />
      </ReplyJumpContext>
    )
  }
}
