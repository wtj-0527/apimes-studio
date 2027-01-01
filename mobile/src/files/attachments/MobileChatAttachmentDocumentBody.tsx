import type { useMarkdownTaskToggle } from '../markdown/use-markdown-task-toggle'
import { MobileFilePreviewEditableSource } from '../preview/MobileFilePreviewEditableSource'
import {
  editorTextOfFileText,
  fileTextOfEditorText
} from '../preview/mobile-file-preview-line-endings'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ScrollView, Text } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { FileText } from '../../components/icons/app-icons'
import { withFrontMatterAsCode } from '../markdown/mobile-markdown-front-matter'
import { MermaidDiagram } from '../../components/mermaid/MermaidDiagram'
import { detectMobileFileLanguage } from '../session-documents/mobile-file-language'
import { MobileMarkdown } from '../../components/markdown/MobileMarkdown'
import { MOBILE_MARKDOWN_DOCUMENT_SCALE } from '../../components/markdown/mobile-markdown-styles'
import {
  MobileLoadErrorState,
  MobileOfflineState,
  MobileStateView
} from '../../components/feedback/MobileStateView'
import { HostUpdateNotice } from '../../host-update-notice/HostUpdateNotice'
import { useMobileTranslation, useMobileUiLocale } from '../../i18n/use-mobile-translation'
import { useThemedStyles } from '../../theme/themed-styles'
import { createAttachmentTextPreviewHook } from '../../../../src/shared/attachment-text/use-attachment-text-preview'
import type { AttachmentTextRead } from '../../../../src/shared/attachment-text/attachment-text-source'
import { MobileMarkdownLinksContext } from '../../components/markdown/links/mobile-markdown-links-context'
import { formatPreviewByteLength } from '../preview/mobile-file-preview-response'
import { MobileFilePreviewSourceText } from '../preview/MobileFilePreviewSourceText'
import { MobileSvgPreview } from '../preview/documents/MobileSvgPreview'
import { MobileHtmlPreview } from '../preview/documents/MobileHtmlPreview'
import {
  MobileNativeChatPageFrame,
  pageRunsScripts
} from '../../session/native-chat/visual/MobileNativeChatPageFrame'
import { useMobileNativeChatVisualFrameGrant } from '../../session/native-chat/visual/use-mobile-native-chat-visual-frame-grant'
import type { MobilePreviewMode } from '../preview/documents/MobilePreviewSourceTabs'
import { filePreviewStylesSheet } from '../preview/mobile-file-preview-styles'
import { spacing } from '../../theme/mobile-theme'
import { AttachmentTextScrollView } from './AttachmentTextScrollView'
import { formatAttachmentPreviewError } from './attachment-preview-error'
import { useRouteShown } from '../../navigation/route-shown'
import type { AttachmentDocumentKind } from './use-mobile-chat-attachment-document'
import {
  TEXT_ATTACHMENT_HOST_UPDATE_ERROR,
  useStableMobileChatAttachmentReader
} from './mobile-chat-attachment-read'
import type { MobileChatAttachmentDocumentContent } from './mobile-chat-attachment-document-read'
import type { MobileChatFileEditing } from '../chat-files/mobile-chat-file-editing'
import type { MobileMarkdownLinks } from '../../components/markdown/links/mobile-markdown-links-context'

const useAttachmentTextPreview = createAttachmentTextPreviewHook({
  useState,
  useEffect,
  useCallback,
  startPaused: true
})

type PagedSource = {
  path: string
  read: AttachmentTextRead
  ready: boolean
  visible: boolean
  reconnect: (() => void) | null
  hostId: string
}

function ChatAttachmentPagedSource({ path, read, ready, visible, reconnect, hostId }: PagedSource) {
  const t = useMobileTranslation()
  const stableRead = useStableMobileChatAttachmentReader(read)
  const shown = useRouteShown()
  const { source, revision, error, demand, retry } = useAttachmentTextPreview(path, stableRead)
  const lastReader = useRef(read)
  useLayoutEffect(() => {
    if (visible && ready && lastReader.current !== read) {
      lastReader.current = read
      source.setViewportPaused(true)
      if (error) {
        retry()
        return
      }
    }
    source.setViewportPaused(!visible || !ready)
  }, [error, read, ready, retry, source, visible])
  if (error === TEXT_ATTACHMENT_HOST_UPDATE_ERROR) {
    return (
      <HostUpdateNotice
        variant="screen"
        hostId={hostId}
        feature={t(
          'chat.textAttachmentPreview.hostUpdateFeature',
          'Text attachments need a newer version.'
        )}
      />
    )
  }
  if (error) {
    return <MobileLoadErrorState error={formatAttachmentPreviewError(error, t)} onRetry={retry} />
  }
  return (
    <AttachmentTextScrollView
      source={source}
      revision={revision}
      demand={demand}
      visible={shown}
      offline={ready ? null : <MobileOfflineState onReconnect={reconnect} />}
    />
  )
}

type Props = {
  document: MobileChatAttachmentDocumentContent
  content: string
  name: string
  kind: AttachmentDocumentKind
  mode: MobilePreviewMode
  /** Set while the text itself is being written. */
  editing: MobileChatFileEditing | null
  taskToggle: ReturnType<typeof useMarkdownTaskToggle>
  links: MobileMarkdownLinks
  onOpenFile: (pathText: string) => void
  confined: boolean
  paged: PagedSource
}

/** A read document as its kind is shown, or its text to write in. */
export function MobileChatAttachmentDocumentBody({
  document,
  content,
  name,
  kind,
  mode,
  editing,
  taskToggle,
  links,
  onOpenFile,
  confined,
  paged
}: Props): React.JSX.Element {
  const styles = useThemedStyles(filePreviewStylesSheet)
  const t = useMobileTranslation()
  const locale = useMobileUiLocale()
  const insets = useSafeAreaInsets()
  const runsScripts = useMobileNativeChatVisualFrameGrant()
  if (editing) {
    return (
      <MobileFilePreviewEditableSource
        title={name}
        draftContent={editorTextOfFileText(content)}
        lineColumn={null}
        onDraftChange={(typed) => editing.edit(fileTextOfEditorText(typed, document.content))}
      />
    )
  }
  if (content.length === 0) {
    return (
      <MobileStateView icon={FileText} title={t('files.filePreviewBody.emptyFile', 'Empty file')} />
    )
  }
  if (document.truncated && (kind !== 'markdown' || mode === 'source')) {
    return <ChatAttachmentPagedSource {...paged} />
  }
  if (kind === 'text' && detectMobileFileLanguage(name) === 'mermaid') {
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.markdownContent}>
        <MermaidDiagram source={content} base={13} />
      </ScrollView>
    )
  }
  if (kind !== 'markdown' || mode === 'source') {
    const renderSource = () => (
      <MobileFilePreviewSourceText
        relativePath={name}
        content={content}
        truncated={false}
        byteLength={document.byteLength}
      />
    )
    return kind === 'svg' ? (
      <MobileSvgPreview markup={content} title={name} mode={mode} renderSource={renderSource} />
    ) : kind === 'html' && runsScripts && mode === 'preview' && pageRunsScripts(content) ? (
      <MobileNativeChatPageFrame html={content} />
    ) : kind === 'html' ? (
      <MobileHtmlPreview html={content} mode={mode} renderSource={renderSource} />
    ) : (
      renderSource()
    )
  }
  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.markdownContent,
        { paddingBottom: insets.bottom + spacing.xl }
      ]}
    >
      {document.truncated ? (
        <Text style={styles.truncatedNote}>
          {t(
            'chat.attachmentPreview.markdownTruncated',
            'Showing first {{loaded}} of {{total}}. Tap Source for the rest.',
            {
              loaded: formatPreviewByteLength(document.loadedBytes, t, locale),
              total: formatPreviewByteLength(document.byteLength, t, locale)
            }
          )}
        </Text>
      ) : null}
      <MobileMarkdownLinksContext value={links}>
        <MobileMarkdown
          content={withFrontMatterAsCode(content)}
          textScale={MOBILE_MARKDOWN_DOCUMENT_SCALE}
          onOpenFile={onOpenFile}
          authoredFileLinksOnly={confined}
          taskToggle={taskToggle}
        />
      </MobileMarkdownLinksContext>
    </ScrollView>
  )
}
