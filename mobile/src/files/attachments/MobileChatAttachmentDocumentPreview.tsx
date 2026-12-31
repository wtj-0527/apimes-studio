import { fileEditDraftKey } from '../../drafts/document-edit-draft-rows'
import { intlLocaleFor } from '../../i18n/ui-intl-locale'
import { useKeyboardOcclusion } from '../../platform/keyboard/keyboard-occlusion'
import { MobileChatFileNotice, mobileChatFileSaveLabel } from '../chat-files/MobileChatFileNotice'
import { useMobileChatFileEditor } from '../chat-files/use-mobile-chat-file-editor'
import { useMarkdownTaskToggle } from '../markdown/use-markdown-task-toggle'
import { useConflictComputerName } from '../preview/MobileFilePreviewConflictBar'
import { MobileChatFileSheets } from '../../session/native-chat/transcript/message-content/MobileChatFileSheets'
import { useMobileChatFileCard } from '../../session/native-chat/transcript/message-content/use-mobile-chat-file-card'
import { MobileChatDocumentDownload } from './MobileChatDocumentDownload'
import { useCallback, useEffect, useMemo, useState, useRef } from 'react'
import { View } from 'react-native'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'
import { Check, ChevronLeft, Copy, Ellipsis, Pencil } from '../../components/icons/app-icons'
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
import { useMobileCopyFeedback } from '../../platform/clipboard/use-mobile-copy-feedback'
import { triggerError } from '../../platform/haptics/haptics'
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
import type { ActionSheetAction } from '../../components/sheets/ActionSheetModal'
import type { MobileFilePreviewRouteParams } from '../preview/mobile-file-preview-route'
import {
  exceedsAttachmentClipboardFrame,
  MobileChatAttachmentPreview
} from './MobileChatAttachmentPreview'
import { formatAttachmentPreviewError } from './attachment-preview-error'
import {
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR,
  useMobileChatAttachmentReader
} from './mobile-chat-attachment-read'
import {
  readMobileChatAttachmentDocument,
  type MobileChatAttachmentDocumentContent
} from './mobile-chat-attachment-document-read'
import { MobileChatAttachmentDocumentBody } from './MobileChatAttachmentDocumentBody'

type State =
  | { status: 'loading' }
  | { status: 'waiting' }
  | ({ status: 'ready' } & MobileChatAttachmentDocumentContent)
  | { status: 'error'; message: string }

export function MobileChatAttachmentDocumentPreview({
  params,
  kind
}: {
  params: MobileFilePreviewRouteParams
  kind: 'markdown' | 'html' | 'svg' | 'text'
}) {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const executionHost = useWorkspaceExecutionHost()
  const router = useWorkspaceRouteHandoff()
  const { copyText, copiedText, copiedLabel, copyAnnouncement } = useMobileCopyFeedback()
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
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<State>({ status: 'loading' })
  const stateRef = useRef(state)
  const loadedKeyRef = useRef<string | null>(null)
  useEffect(() => {
    stateRef.current = state
  })

  useEffect(() => {
    const loadKey = `${path}\0${attempt}`
    if (loadedKeyRef.current === loadKey && stateRef.current.status === 'ready') {
      return
    }
    if (!client || clientState !== 'connected') {
      setState({ status: 'waiting' })
      return
    }
    loadedKeyRef.current = loadKey
    const controller = new AbortController()
    // A newer version replaces the one on screen without a blank page between.
    setState((shown) => (shown.status === 'ready' ? shown : { status: 'loading' }))
    void readMobileChatAttachmentDocument(read, path, controller.signal).then(
      (result) => !controller.signal.aborted && setState({ status: 'ready', ...result }),
      (error: unknown) =>
        !controller.signal.aborted &&
        setState((shown) =>
          shown.status === 'ready'
            ? shown
            : {
                status: 'error',
                message:
                  error instanceof Error ? error.message : 'Unable to open attachment. Try again.'
              }
        )
    )
    return () => {
      controller.abort()
    }
  }, [attempt, client, clientState, path, read])

  const retry = useCallback(() => setAttempt((count) => count + 1), [])
  const {
    offered,
    editing,
    shown: edited,
    leave
  } = useMobileChatFileEditor({
    client,
    connected: clientState === 'connected',
    path,
    draftKey: fileEditDraftKey(
      { hostId: params.hostId, executionHost, worktreeId: params.worktreeId },
      path
    ),
    hostText: state.status === 'ready' && !state.truncated ? state.content : null,
    readOf: state,
    reload: retry
  })
  const [writing, setWriting] = useState(false)
  const file = useMobileChatFileCard(path)
  const [asked, setAsked] = useState(false)
  const computer = useConflictComputerName(params.hostId)
  const keyboardHeight = useKeyboardOcclusion()
  const words = useMemo(() => ({ t, locale: intlLocaleFor(locale) }), [locale, t])
  const content = edited?.text ?? (state.status === 'ready' ? state.content : '')
  const taskToggle = useMarkdownTaskToggle(kind === 'markdown' ? editing : null, content)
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
  const markdownLinks = useMobileMarkdownPreviewLinks(
    client,
    linkParams,
    clientState === 'connected',
    content
  )
  const forceReconnect = useForceReconnect()
  const reconnect = useMemo(
    () =>
      connectionRetryAction({
        hostId: params.hostId,
        needsReconnect: state.status === 'waiting' || clientState !== 'connected',
        forceReconnect,
        reload: retry
      }),
    [clientState, forceReconnect, params.hostId, retry, state.status]
  )
  const hasContent = state.status === 'ready' && content.length > 0
  const labels = hasContent
    ? previewSourceSwitchLabels({ ...state, content, kind }, false, t)
    : null
  const canCopy = hasContent && !state.truncated
  const copied = state.status === 'ready' && copiedText === content
  const copy = () => {
    if (state.status !== 'ready' || state.truncated || content.length === 0) {
      return
    }
    if (exceedsAttachmentClipboardFrame(content)) {
      triggerError()
      showToast(
        t(
          'chat.textAttachmentPreview.copyFrame',
          'Full Copy for this attachment needs the upcoming phone update.'
        )
      )
      return
    }
    void copyText(content, () => {
      triggerError()
      showToast(t('components.sourceCopyButton.couldNotCopy', "Couldn't copy"))
    })
  }

  const menu: ActionSheetAction[] = [
    ...(canCopy
      ? [{ id: 'copy', label: t('common.copy', 'Copy'), icon: Copy, onPress: copy }]
      : []),
    ...file.actions.map((action) => ({
      ...action,
      onPress: () => {
        setAsked(true)
        // What was just written belongs in the copy too.
        void leave().then(action.onPress)
      }
    }))
  ]
  const write = (): void => {
    if (!editing) {
      showToast(
        t('files.chatFile.updateHost', 'Update APIMes Studio on “{{computer}}” to edit here.', {
          computer: computer ?? t('files.chatFile.thatComputer', 'the chat’s computer')
        })
      )
      return
    }
    if (writing) {
      void editing.flush()
    }
    setWriting(!writing)
  }
  // The paged reader copies and scrolls a text of any length.
  if (
    kind === 'text' &&
    state.status === 'ready' &&
    state.truncated &&
    detectMobileFileLanguage(name) === 'plaintext'
  ) {
    return <MobileChatAttachmentPreview params={params} />
  }

  let body: React.ReactNode
  if (state.status === 'loading') {
    body = (
      <MobileStateView loading title={t('chat.attachmentPreview.loading', 'Loading attachment…')} />
    )
  } else if (state.status === 'waiting') {
    body = <MobileOfflineState onReconnect={reconnect} />
  } else if (state.status === 'error') {
    body =
      state.message === TEXT_ATTACHMENT_HOST_UPDATE_ERROR ? (
        <HostUpdateNotice
          variant="screen"
          hostId={params.hostId}
          feature={t(
            'chat.textAttachmentPreview.hostUpdateFeature',
            'Text attachments need a newer version.'
          )}
        />
      ) : (
        <MobileLoadErrorState
          error={formatAttachmentPreviewError(state.message, t)}
          onRetry={retry}
        />
      )
  } else {
    body = (
      <MobileChatAttachmentDocumentBody
        document={state}
        content={content}
        name={name}
        kind={kind}
        mode={mode}
        editing={writing ? editing : null}
        taskToggle={taskToggle}
        links={markdownLinks}
        onOpenFile={openFile}
        confined={params.confined === '1'}
        paged={{
          path,
          read,
          ready: client !== null && clientState === 'connected',
          hostId: params.hostId
        }}
      />
    )
  }

  return (
    <View style={styles.container}>
      {copyAnnouncement}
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
            state.status === 'ready' ? (
              <NavBarSubtitleText live>
                {mobileChatFileSaveLabel(edited, words) ??
                  formatPreviewByteLength(state.byteLength, t, locale)}
              </NavBarSubtitleText>
            ) : undefined
          }
          trailing={
            <>
              {writing || editing || (offered === false && canCopy) ? (
                <NavBarButton
                  icon={writing ? Check : Pencil}
                  accessibilityLabel={writing ? t('common.done', 'Done') : t('common.edit', 'Edit')}
                  onPress={write}
                />
              ) : null}
              {menu.length > 0 && !writing ? (
                <NavBarButton
                  icon={copied ? Check : Ellipsis}
                  accessibilityLabel={copied ? copiedLabel : t('chat.botFile.more', 'More')}
                  onPress={() => file.setSheet('menu')}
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
      {editing && edited ? (
        <View style={writing ? { paddingBottom: keyboardHeight } : undefined}>
          <MobileChatFileNotice
            editing={editing}
            shown={edited}
            words={words}
            readLatest={readLatest}
          />
        </View>
      ) : null}
      {writing ? null : (
        <SafeAreaView edges={['bottom']}>
          {asked ? <MobileChatDocumentDownload controls={file} /> : null}
        </SafeAreaView>
      )}
      <MobileChatFileSheets path={path} controls={{ ...file, actions: menu }} />
      <TransientToast message={toast} bottomInset={insets.bottom} />
    </View>
  )
}
