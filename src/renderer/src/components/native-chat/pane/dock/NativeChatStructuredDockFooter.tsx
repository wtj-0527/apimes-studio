import type { RefObject } from 'react'
import { RecoverableRenderErrorBoundary } from '@/components/error-boundaries/RecoverableRenderErrorBoundary'
import { structuredAgentSessionDraftScopeKey } from '@/store/native-chat/drafts/native-chat-draft-scope'
import { NativeChatComposer } from '../../composer/NativeChatComposer'
import type { NativeChatComposerHandle } from '@/store/native-chat/mounted-composers/native-chat-composer-handle'
import { NativeChatInstallSlot } from '../../host-access/NativeChatInstallSlot'
import type { NativeChatStructuredViewProps } from '../../native-chat-view-types'
import { useUsageLimitHoldsQueue } from '../../queue/use-usage-limit-holds-queue'
import { NativeChatDockStandaloneJoinedCardSlot } from './native-chat-dock-joined-card'
import { ApimesModelPickerSetupContext } from '../../host-access/apimes-model-picker-setup'
import type { NativeChatHostSetup } from '../../host-access/native-chat-host-setup'

type ComposerProps = Parameters<typeof NativeChatComposer>[0]

/** Bottom of a structured chat's dock: standalone joined card (when no joinable surface is shown),
 *  agent install slot, and the chat composer. */
export function NativeChatStructuredDockFooter({
  pane,
  paneKey,
  composerRef,
  composerShown,
  install,
  setupFailedInCard,
  composerStopControls,
  steerHead,
  editNewestQueued,
  transport,
  notices,
  messages,
  setup
}: {
  pane: Omit<NativeChatStructuredViewProps, 'mode'>
  paneKey: string
  composerRef: RefObject<NativeChatComposerHandle | null>
  composerShown: boolean
  install: Parameters<typeof NativeChatInstallSlot>[0]['install'] & {
    unavailableHint?: string
  }
  setupFailedInCard: boolean
  composerStopControls: Partial<ComposerProps>
  steerHead: ComposerProps['steerHead']
  editNewestQueued: ComposerProps['editNewestQueued']
  transport: ComposerProps['structuredTransport']
  notices: ComposerProps['notices']
  messages: NonNullable<ComposerProps['recallSource']>['messages']
  /** APIMes: the chat's host setup, for the composer's model picker (apimes-model-picker-setup.ts). */
  setup?: NativeChatHostSetup | null
}): React.JSX.Element {
  const limitHeld = useUsageLimitHoldsQueue()
  return (
    <>
      <NativeChatDockStandaloneJoinedCardSlot />
      {composerShown && (
        <RecoverableRenderErrorBoundary
          boundaryId="native-chat.install-slot"
          surface="terminal-workbench"
          compact
          resetKey={pane.sessionId}
        >
          <NativeChatInstallSlot install={install} inCard={setupFailedInCard} />
        </RecoverableRenderErrorBoundary>
      )}
      {composerShown ? (
        <ApimesModelPickerSetupContext.Provider value={setup ?? null}>
          <NativeChatComposer
            ref={composerRef}
            terminalTabId={pane.tabId}
            paneKey={paneKey}
            draftScopeKey={structuredAgentSessionDraftScopeKey(pane.sessionId)}
            targetPtyId={null}
            agent={pane.agent}
            {...composerStopControls}
            unavailableHint={install.unavailableHint}
            steerHead={limitHeld ? undefined : steerHead}
            editNewestQueued={editNewestQueued}
            structuredTransport={transport}
            notices={notices}
            recallSource={{ messages, withoutImageMarkers: true }}
          />
        </ApimesModelPickerSetupContext.Provider>
      ) : null}
    </>
  )
}
