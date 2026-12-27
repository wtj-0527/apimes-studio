// @protected-copy: drawn inside the security-surface setup dialog
// Why Telegram can't be connected by QR code, with the step that helps; a bot token needs none of it.
import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useConnectorAccess } from '@/lib/bot-connector-access'
import { sharingNeedsPlan } from '#shared/bots/connector-access'
import type { ExecutionHostId } from '#shared/execution-host/execution-host'
import { ConnectorPlanNoticeView } from '../connector-plan/ConnectorPlanNotice'

export function TelegramScanNotice({ hostId }: { hostId: ExecutionHostId }): React.JSX.Element {
  const t = useTranslate()
  const access = useConnectorAccess(hostId)
  if (sharingNeedsPlan(access)) {
    return (
      <ConnectorPlanNoticeView
        access={access}
        hostId={hostId}
        text={t(
          'bots.telegram.setup.scanNeedsPlan',
          'Connecting by QR code comes with a Studio subscription. Without one, you can use a bot token.'
        )}
      />
    )
  }
  if (access.state === 'signed-out' || access.state === 'needs-sign-in') {
    return (
      <ConnectorPlanNoticeView
        access={access}
        hostId={hostId}
        text={t(
          'bots.telegram.setup.scanNeedsSignIn',
          'Sign in to your APIMes account to connect by QR code, or use a bot token.'
        )}
      />
    )
  }
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {t(
        'bots.telegram.setup.scanUnavailable',
        'Connecting by QR code isn’t available right now. You can use a bot token instead.'
      )}
    </p>
  )
}
