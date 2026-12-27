import { useContext, useEffect, useState } from 'react'
import { useEditorState, type Editor } from '@tiptap/react'
import { AlertCircle, RotateCw, X } from 'lucide-react'
import { FileTypeIcon } from '@/components/icons/FileTypeIcon'
import { useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import { runtimeTargetForOwnerEnvironment } from '@/runtime/rpc/targets/runtime-client-target'
import { userNamedFileAccess } from '@/lib/files/access/local-file-access'
import { formatBytes } from '../../../../../../shared/text/format-bytes'
import {
  chatFileBaseName,
  chatFileTypeLabel,
  splitChatFileName
} from '../../../../../../shared/native-chat/attachments/chat-file-name'
import { isChatAttachmentStorePath } from '../../../../../../shared/native-chat/attachments/native-chat-text-attachment-references'
import { useNativeChatLinkClick } from '../../links/actions/native-chat-link-click-context'
import { handleChatAttachmentClick } from '../../media/text/native-chat-attachment-click'
import { NativeChatAttachmentOpener } from '../../media/text/NativeChatTextAttachments'
import { botFileSize } from '../../media/files/bot-file-download-store'
import { NativeChatUploadProgressRing } from '../../files/NativeChatUploadProgressRing'
import {
  retryNativeChatStagedUpload,
  uploadProgressPercent,
  useNativeChatStagedUploadState
} from '../../../../store/native-chat/drafts/native-chat-staged-uploads'
import { composerRowFiles, removeComposerRowFile } from './native-chat-composer-file-row'

const NO_FILES: string[] = []

/** The draft's attached files as chips above the text, as the phone shows them. */
export function NativeChatComposerFileRow({
  editor,
  environmentId
}: {
  editor: Editor | null
  environmentId?: string
}): React.JSX.Element | null {
  const files =
    useEditorState({
      editor,
      selector: ({ editor: current }) => (current ? composerRowFiles(current.state.doc) : NO_FILES),
      equalityFn: (a, b) =>
        a === b || (a?.length === b?.length && !!a?.every((p, i) => p === b?.[i]))
    }) ?? NO_FILES
  if (!editor || files.length === 0) {
    return null
  }
  return (
    <div data-native-chat-composer-files="" className="mb-1.5 flex flex-wrap gap-2 px-1 pt-1">
      {files.map((path) => (
        <NativeChatComposerFileChip
          key={path}
          path={path}
          environmentId={environmentId}
          onRemove={editor.isEditable ? () => removeComposerRowFile(editor, path) : undefined}
        />
      ))}
    </div>
  )
}

export function NativeChatComposerFileChip({
  path,
  environmentId,
  onRemove
}: {
  path: string
  environmentId?: string
  onRemove?: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const name = chatFileBaseName(path)
  const { stem, extension } = splitChatFileName(name)
  const size = useChatFileSize(path, environmentId)
  const upload = useNativeChatStagedUploadState(path)
  const progress = uploadProgressPercent(upload)
  const failed = upload?.status === 'failed'
  const type = chatFileTypeLabel(name) ?? t('components.native-chat.botFile.file', 'File')
  const open = useContext(NativeChatAttachmentOpener)
  const onLinkClick = useNativeChatLinkClick()
  const stored = isChatAttachmentStorePath(path)
  const openPreview = open && stored && open.canOpen(path) ? () => open.open(path) : null
  const openFile = open && !stored && open.canOpen(path) ? () => open.open(path) : null
  const canOpen = Boolean(openPreview || openFile || (stored && onLinkClick))
  return (
    <div className="relative shrink-0 pt-1 pr-1">
      <button
        type="button"
        disabled={!canOpen}
        title={failed ? upload.reason : path}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) =>
          handleChatAttachmentClick(event, { path, onLinkClick, openPreview, openFile })
        }
        className={cn(
          'flex h-12 w-56 items-center gap-2 rounded-lg border bg-chat-canvas py-1.5 pr-2.5 pl-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          canOpen ? 'cursor-pointer hover:border-ring' : 'cursor-default',
          failed ? 'border-destructive/70' : 'border-chat-code-border'
        )}
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-chat-code-surface">
          {failed ? (
            <AlertCircle className="size-4 text-destructive" aria-hidden />
          ) : progress !== undefined ? (
            <NativeChatUploadProgressRing state={upload} size="sm" label={name} />
          ) : (
            <FileTypeIcon filePath={path} className="size-4" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 text-sm leading-5 text-chat-foreground">
            <span className="truncate">{stem}</span>
            <span className="shrink-0">{extension}</span>
          </span>
          <span
            className={cn(
              'truncate text-xs leading-4 tabular-nums',
              failed ? 'text-destructive' : 'text-chat-foreground-faint'
            )}
          >
            {failed
              ? upload.reason
              : progress !== undefined
                ? `${type} · ${progress}%`
                : size === null
                  ? type
                  : `${type} · ${formatBytes(size)}`}
          </span>
        </span>
      </button>
      {failed ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => retryNativeChatStagedUpload(path)}
          aria-label={t('components.native-chat.composer.retryUpload', 'Retry upload')}
          title={t('components.native-chat.composer.retryUpload', 'Retry upload')}
          className="absolute right-3 bottom-3 flex size-5 cursor-pointer items-center justify-center rounded-sm text-destructive hover:bg-destructive/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <RotateCw className="size-3" aria-hidden />
        </button>
      ) : null}
      {onRemove ? (
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={onRemove}
          aria-label={t('components.native-chat.composer.removeFile', 'Remove {{name}}', { name })}
          title={t('components.native-chat.composer.removeFile', 'Remove {{name}}', { name })}
          className="absolute top-0 right-0 flex size-4 cursor-pointer items-center justify-center rounded-full border border-border bg-chat-canvas text-muted-foreground shadow-xs transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="size-3" aria-hidden />
        </button>
      ) : null}
    </div>
  )
}

/** The file's size: a stored file's from its host, a picked local file's from disk; null while
 *  unknown or when neither can say. */
function useChatFileSize(path: string, environmentId?: string): number | null {
  const [size, setSize] = useState<number | null>(null)
  useEffect(() => {
    const read = isChatAttachmentStorePath(path)
      ? botFileSize(path, runtimeTargetForOwnerEnvironment(environmentId ?? null))
      : environmentId
        ? null
        : window.api.fs
            .stat({ filePath: path, access: userNamedFileAccess() })
            .then((stat) => (stat.isDirectory ? null : stat.size))
            .catch(() => null)
    if (!read) {
      return undefined
    }
    let live = true
    void read.then((bytes) => live && bytes !== null && setSize(bytes))
    return () => {
      live = false
    }
  }, [environmentId, path])
  return size
}
