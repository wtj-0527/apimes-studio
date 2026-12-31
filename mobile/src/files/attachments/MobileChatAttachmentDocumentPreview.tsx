import { fileEditDraftKey } from '../../drafts/document-edit-draft-rows'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useKeyboardOcclusion } from '../../platform/keyboard/keyboard-occlusion'
import { MobileChatFileCopyProgress } from '../chat-files/MobileChatFileCopyProgress'
import { MobileChatFileNotice } from '../chat-files/MobileChatFileNotice'
import {
  mobileChatFileRefusalWords,
  mobileChatFileSaveLabel
} from '../chat-files/mobile-chat-file-save-label'
import { useMobileChatFileEditor } from '../chat-files/use-mobile-chat-file-editor'
import { useMarkdownTaskToggle } from '../markdown/use-markdown-task-toggle'
import { useConflictComputerName } from '../preview/MobileFilePreviewConflictBar'
import { MobileChatFileSheets } from '../../session/native-chat/transcript/message-content/MobileChatFileSheets'
import { MobileChatDocumentDownload } from './MobileChatDocumentDownload'
import { useMobileChatDocumentMenu } from './use-mobile-chat-document-menu'
import { useCallback, useMemo, useState } from 'react'
import { View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, ChevronLeft, Ellipsis, Pencil } from '../../components/icons/app-icons'
import { NavBar, NavBarSubtitleText } from '../../components/nav-bar/NavBar'
import { NavBarButton } from '../../components/nav-bar/NavBarButton'
import { detectMobileFileLanguage } from '../session-documents/mobile-file-language'
import {
  MobileLoadErrorState,
  MobileOfflineState,
  MobileStateView
} from '../../components/feedback/MobileStateView'
import { TransientToast, useTransientToast } from '../../components/feedback/TransientToast'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import { useWorkspaceExecutionHost } from '../../navigation/workspace-execution-host'
import { useWorkspaceRouteHandoff } from '../../navigation/workspace-route-handoff'
import { useWorkspaceClient } from '../../worktree/execution-hosts/use-workspace-client'
import { useForceReconnect } from '../../transport/connection/host-client-hooks'
import { connectionRetryAction } from '../../transport/connection/connection-retry-action'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { chatTextAttachmentName } from '../../../../src/shared/native-chat/attachments/native-chat-text-attachment-references'
import { useMobileMarkdownFileLinkOpener } from '../markdown/use-mobile-markdown-file-link-opener'
import { useMobileMarkdownPreviewLinks } from '../markdown/mobile-markdown-preview-file-links'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import {
  MobilePreviewSourceTabs,
  previewSourceSwitchLabels,
  type MobilePreviewMode
} from '../preview/documents/MobilePreviewSourceTabs'
import { filePreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import type { MobileFilePreviewRouteParams } from '../preview/mobile-file-preview-route'
import { MobileChatAttachmentPreview } from './MobileChatAttachmentPreview'
import { formatAttachmentPreviewError } from './attachment-preview-error'
import {
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR,
  useMobileChatAttachmentReader
} from './mobile-chat-attachment-read'
import {
  readMobileChatAttachmentDocument,
  type MobileChatAttachmentDocumentContent
} from './mobile-chat-attachment-document-read'
import {
  useMobileChatAttachmentDocument,
  type AttachmentDocumentKind,
  type MobileChatAttachmentDocumentState
} from './use-mobile-chat-attachment-document'
import { MobileChatAttachmentDocumentBody } from './MobileChatAttachmentDocumentBody'

export function MobileChatAttachmentDocumentPreview({
  params,
  kind
}: {
  params: MobileFilePreviewRouteParams
  kind: AttachmentDocumentKind
}) {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const executionHost = useWorkspaceExecutionHost()
  const router = useWorkspaceRouteHandoff()
  const { client, state: clientState } = useWorkspaceClient(params.hostId)
  const path = params.absolutePath ?? ''
  const name = chatTextAttachmentName(
    path,
    t('chat.textAttachmentPreview.pastedText', 'Pasted text')
  )
  const read = useMobileChatAttachmentReader(client, clientState)
  const insets = useSafeAreaInsets()
  const { message: toast, showToast } = useTransientToast()
  const [mode, setMode] = useState<MobilePreviewMode>('preview')
  const connected = read.connected
  const { state, hostText, unread, visible, retry } = useMobileChatAttachmentDocument(
    read,
    params.hostId,
    path,
    kind
  )
  const {
    refusal,
    editable,
    askAgain,
    editing,
    shown: edited,
    leave
  } = useMobileChatFileEditor({
    client,
    connected,
    path,
    draftKey: fileEditDraftKey(
      { hostId: params.hostId, executionHost, worktreeId: params.worktreeId },
      path
    ),
    hostText,
    unread,
    readOf: state,
    reload: retry
  })
  const [asked, setWriting] = useState(false)
  const writing = asked && !unread
  const { document, content, isDraft } = shownDocument(state, unread, edited)
  const computer = useConflictComputerName(params.hostId)
  const keyboardHeight = useKeyboardOcclusion()
  const words = useMemo(() => ({ t, locale: intlLocaleFor(locale) }), [locale, t])
  const taskToggle = useMarkdownTaskToggle(kind === 'markdown' ? editable : null, content)
  const readLatest = useCallback(async (): Promise<string> => {
    const latest = await readMobileChatAttachmentDocument(read, path)
    if (latest.truncated) {
      throw new Error('Too long to show here')
    }
    return latest.content
  }, [path, read])

  const linkParams = useMemo<MobileFilePreviewRouteParams>(
    () => ({ ...params, ...(executionHost ? { executionHost } : {}) }),
    [executionHost, params]
  )
  const openFile = useMobileMarkdownFileLinkOpener({
    client,
    linkParams,
    pushPreviewRoute: router.push,
    onOpenFailed: showToast
  })
  const markdownLinks = useMobileMarkdownPreviewLinks(client, linkParams, connected, content)
  const forceReconnect = useForceReconnect()
  const reconnect = useMemo(
    () =>
      connectionRetryAction({
        hostId: params.hostId,
        needsReconnect: state.status === 'waiting' || !connected,
        forceReconnect,
        reload: retry
      }),
    [connected, forceReconnect, params.hostId, retry, state.status]
  )
  const hasContent = document !== null && content.length > 0
  const labels = hasContent
    ? previewSourceSwitchLabels({ ...document, status: 'ready', content, kind }, false, t)
    : null
  const canCopy = hasContent && !document.truncated
  const menu = useMobileChatDocumentMenu({
    path,
    copyable: canCopy ? content : null,
    editing,
    shown: edited,
    client,
    leave,
    showToast
  })
  const write = (): void => {
    if (!writing && !editable) {
      askAgain()
      showToast(mobileChatFileRefusalWords(t, refusal, computer))
      return
    }
    if (writing) {
      void editing?.flush()
    }
    setWriting(!writing)
  }
  // The paged reader copies and scrolls a text of any length.
  if (kind === 'text' && document?.truncated && detectMobileFileLanguage(name) === 'plaintext') {
    return <MobileChatAttachmentPreview params={params} />
  }

  let body: React.ReactNode
  if (document) {
    body = (
      <MobileChatAttachmentDocumentBody
        document={document}
        content={content}
        name={name}
        kind={kind}
        mode={mode}
        editing={writing ? editing : null}
        taskToggle={taskToggle}
        links={markdownLinks}
        onOpenFile={openFile}
        confined={params.confined === '1'}
        paged={{ path, read, ready: connected, visible, reconnect, hostId: params.hostId }}
      />
    )
  } else if (state.status !== 'ready') {
    body = (
      <MissingDocument state={state} hostId={params.hostId} reconnect={reconnect} retry={retry} />
    )
  }

  return (
    <View style={styles.container}>
      {menu.copyAnnouncement}
      <SafeAreaView edges={['top']} style={styles.header}>
        <NavBar
          leading={
            <NavBarButton
              icon={ChevronLeft}
              accessibilityLabel={t('common.back', 'Back')}
              onPress={() => void leave().then(() => router.back())}
            />
          }
          title={name}
          fileTitle
          subtitle={
            document ? (
              <NavBarSubtitleText live>
                {mobileChatFileSaveLabel(edited, words, isDraft) ??
                  formatPreviewByteLength(document.byteLength, t, locale)}
              </NavBarSubtitleText>
            ) : undefined
          }
          trailing={
            <>
              {writing || (!unread && (editing || (refusal && canCopy))) ? (
                <NavBarButton
                  icon={writing ? Check : Pencil}
                  accessibilityLabel={writing ? t('common.done', 'Done') : t('common.edit', 'Edit')}
                  onPress={write}
                />
              ) : null}
              {menu.controls.actions.length > 0 && !writing ? (
                <NavBarButton
                  icon={menu.copied ? Check : Ellipsis}
                  accessibilityLabel={
                    menu.copied ? menu.copiedLabel : t('chat.botFile.more', 'More')
                  }
                  onPress={() => menu.controls.setSheet('menu')}
                />
              ) : null}
            </>
          }
          accessory={
            labels && !writing ? (
              <MobilePreviewSourceTabs mode={mode} onModeChange={setMode} {...labels} />
            ) : null
          }
        />
      </SafeAreaView>
      {body}
      <View style={writing ? { paddingBottom: keyboardHeight } : undefined}>
        {editing && edited ? (
          <MobileChatFileNotice
            editing={editing}
            shown={edited}
            words={words}
            copy={menu.copyFile}
            copyText={menu.copyText}
            readLatest={readLatest}
            readAgain={isDraft ? (reconnect ?? retry) : null}
          />
        ) : null}
        <MobileChatFileCopyProgress copy={menu.copyFile.copy} connected={connected} words={words} />
      </View>
      {writing ? null : (
        <SafeAreaView edges={['bottom']}>
          {menu.asked ? <MobileChatDocumentDownload controls={menu.controls} /> : null}
        </SafeAreaView>
      )}
      <MobileChatFileSheets path={path} controls={menu.controls} />
      <TransientToast message={toast} bottomInset={insets.bottom} />
    </View>
  )
}

/** What the page draws: the chat's document, or this phone's edits of it while that can't be read. */
function shownDocument(
  state: MobileChatAttachmentDocumentState,
  unread: boolean,
  edited: { text: string; unsaved: boolean } | null
): { document: MobileChatAttachmentDocumentContent | null; content: string; isDraft: boolean } {
  if (unread && edited?.unsaved) {
    const content = edited.text
    const byteLength = new TextEncoder().encode(content).length
    return {
      document: { content, truncated: false, byteLength, loadedBytes: byteLength },
      content,
      isDraft: true
    }
  }
  const document = state.status === 'ready' ? state : null
  const content = (unread ? null : edited?.text) ?? document?.content ?? ''
  return { document, content, isDraft: false }
}

/** In place of a document that isn't here, or isn't yet. */
function MissingDocument({
  state,
  hostId,
  reconnect,
  retry
}: {
  state: Exclude<MobileChatAttachmentDocumentState, { status: 'ready' }>
  hostId: string
  reconnect: (() => void) | null
  retry: () => void
}): React.JSX.Element {
  const t = useMobileTranslation()
  if (state.status === 'loading') {
    return (
      <MobileStateView loading title={t('chat.attachmentPreview.loading', 'Loading attachment…')} />
    )
  }
  if (state.status === 'waiting') {
    return <MobileOfflineState onReconnect={reconnect} />
  }
  return state.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR ? (
    <HostUpdateNotice
      variant="screen"
      hostId={hostId}
      feature={t(
        'chat.textAttachmentPreview.hostUpdateFeature',
        'Text attachments need a newer version.'
      )}
    />
  ) : (
    <MobileLoadErrorState error={formatAttachmentPreviewError(state.message, t)} onRetry={retry} />
  )
}
