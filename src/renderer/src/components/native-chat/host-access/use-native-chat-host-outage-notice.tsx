import { Loader2 } from 'lucide-react'
import { retrySharedBotAtClick } from '@/components/bots/sharing/shared-bot-retry'
import { useSharedBotHostOf } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import {
  LOCAL_EXECUTION_HOST_ID,
  toRuntimeExecutionHostId
} from '../../../../../shared/execution-host/execution-host'
import { NativeChatHostRetryText } from './NativeChatHostRetryText'
import { connectRuntimeHostAndReloadProjects } from '@/runtime/hosts/connections/runtime-environment-explicit-connect'
import { useNativeChatViewGuard } from '../pane/ownership/native-chat-view-memory'
import { useTranslate } from '@/i18n/use-translate'
import {
  openWslHostSetAsideDialog,
  useWslHostToSetAside
} from '@/runtime/hosts/wsl/wsl-host-set-aside'
import {
  getSetAsideButtonLabel,
  getSetAsideNeededLabel
} from '@/runtime/hosts/wsl/wsl-host-set-aside-copy'
import { startWslHostAndReloadProjects } from '@/runtime/hosts/wsl/wsl-host-user-start'
import type { NativeChatComposerNotice } from '../composer/controls/native-chat-composer-notice'
import { nativeChatHostOfflineNoticeContent } from '../attachments/uploads/native-chat-upload-refusal-copy'
import type { NativeChatHostOutage } from './use-native-chat-host-outage'

export function useNativeChatHostOutageNotice(
  outage: NativeChatHostOutage | null
): NativeChatComposerNotice | null {
  const t = useTranslate()
  // Kept with the chat tab: a view released mid-reconnect returns still connecting.
  const [connecting, setConnecting] = useNativeChatViewGuard('host-reconnect', false)
  const reconnect = (environmentId: string, start: boolean): void => {
    setConnecting(true)
    void (
      start
        ? startWslHostAndReloadProjects(environmentId)
        : connectRuntimeHostAndReloadProjects(environmentId)
    ).finally(() => setConnecting(false))
  }
  const distroToSetAside = useWslHostToSetAside(outage?.environmentId)
  const shared = useSharedBotHostOf(
    outage ? toRuntimeExecutionHostId(outage.environmentId) : LOCAL_EXECUTION_HOST_ID
  )
  if (!outage) {
    return null
  }
  if (outage.kind === 'offline' && distroToSetAside) {
    const { environmentId } = outage
    return {
      key: 'host-outage',
      kind: 'host',
      tone: 'warning',
      text: getSetAsideNeededLabel(distroToSetAside, t),
      action: {
        label: getSetAsideButtonLabel(t),
        onClick: () => openWslHostSetAsideDialog({ environmentId, distro: distroToSetAside }),
        disabled: connecting
      }
    }
  }
  if (outage.kind === 'stopped') {
    return {
      key: 'host-outage',
      kind: 'host',
      tone: 'warning',
      text: t('components.native-chat.hostOutage.stopped', '{{distro}} is stopped', {
        distro: outage.hostLabel
      }),
      action: {
        label: t('components.native-chat.hostOutage.start', 'Start'),
        onClick: () => reconnect(outage.environmentId, true),
        disabled: connecting
      }
    }
  }
  if (shared) {
    const retrying = connecting || shared.retrying === true
    const text =
      retrying || outage.kind !== 'offline'
        ? t('components.native-chat.hostOutage.reconnecting', '{{hostName}} is reconnecting…', {
            hostName: outage.hostLabel
          })
        : t('components.native-chat.hostOutage.offline', '{{hostName}} is offline', {
            hostName: outage.hostLabel
          })
    // Asked again while one is out, it joins that one (`retryNow`).
    const retry = (): void => {
      setConnecting(true)
      void retrySharedBotAtClick(toRuntimeExecutionHostId(shared.environmentId), shared.botName)
        .then((connected) =>
          connected ? connectRuntimeHostAndReloadProjects(shared.environmentId, null) : false
        )
        .finally(() => setConnecting(false))
    }
    return {
      key: 'host-outage',
      kind: 'host',
      tone: outage.kind === 'offline' && !retrying ? 'warning' : 'muted',
      text,
      content: <NativeChatHostRetryText onRetry={retry}>{text}</NativeChatHostRetryText>,
      action: {
        label: retrying
          ? t('bots.row.connecting', 'Connecting…')
          : t('components.native-chat.hostOutage.reconnect', 'Reconnect'),
        ...(retrying ? { icon: <Loader2 className="size-3 animate-spin" aria-hidden /> } : {}),
        onClick: retry,
        disabled: retrying
      }
    }
  }
  const offline = outage.kind === 'offline'
  const text = offline
    ? t('components.native-chat.hostOutage.offline', '{{hostName}} is offline', {
        hostName: outage.hostLabel
      })
    : t('components.native-chat.hostOutage.reconnecting', '{{hostName}} is reconnecting…', {
        hostName: outage.hostLabel
      })
  return {
    key: 'host-outage',
    kind: 'host',
    tone: offline ? 'warning' : 'muted',
    text,
    ...(offline ? { content: nativeChatHostOfflineNoticeContent(text, outage.hostLabel) } : {}),
    ...(outage.canReconnect
      ? {
          action: {
            label: t('components.native-chat.hostOutage.reconnect', 'Reconnect'),
            onClick: () => reconnect(outage.environmentId, false),
            disabled: connecting
          }
        }
      : {})
  }
}
