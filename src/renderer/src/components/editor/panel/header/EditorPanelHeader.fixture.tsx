import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import {
  defineFixture,
  type ComponentFixture
} from '../../../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import {
  setChatFileSaveStatus,
  type ChatFileSaveStatus
} from '@/lib/files/access/chat-file-save-status'
import type { ChatFileWriter } from '#shared/chat-files/chat-file-edit'
import { ChatFileNotice } from '../../save/chat-files/ChatFileNotice'
import { makeRepo, makeWorktree } from '../../../worktree-jump/worktree-jump-palette-test-fixtures'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  __resetLocalWatchPauseStoreForTests,
  applyLocalWatchPausedPayload,
  noteLocalWatchRootHeld
} from '@/lib/editor/external-changes/editor-watch-pause-store'
import {
  resetEditorReloadInFlight,
  runEditorReloadExclusive
} from '../../external-changes/reload-from-disk/editor-reload-in-flight'
import { ExternalFileChangeBanner } from '../../external-changes/ExternalFileChangeBanner'
import { EditorPanelHeader } from './EditorPanelHeader'

const ROOT = '/Users/you/projects/gtm'
const repo = { ...makeRepo(), path: ROOT, displayName: 'gtm' }
const worktree = makeWorktree('wt-gtm', 'gtm', { path: ROOT, isMainWorktree: true })

const file: OpenFile = {
  id: `${ROOT}/copy/launch-copy-v3.md`,
  filePath: `${ROOT}/copy/launch-copy-v3.md`,
  relativePath: 'copy/launch-copy-v3.md',
  worktreeId: worktree.id,
  language: 'markdown',
  isDirty: false,
  mode: 'edit'
}

const store = {
  settings: getDefaultSettings('/home/fixture'),
  repos: [repo],
  worktreesByRepo: { [repo.id]: [worktree] },
  activeWorktreeId: worktree.id,
  openFiles: [file],
  activeFileId: file.id
}

function Header({
  dirty = false,
  of = file
}: {
  dirty?: boolean
  of?: OpenFile
}): React.JSX.Element {
  const shown = dirty ? { ...of, isDirty: true } : of
  return (
    <div className="bg-editor-surface">
      <EditorPanelHeader
        activeFile={shown}
        copiedPathVisible={false}
        isSingleDiff={false}
        isDiffSurface={false}
        isMarkdown
        isCsv={false}
        isNotebook={false}
        hasEditorToggle
        availableEditorToggleModes={['source', 'rich', 'changes']}
        effectiveToggleValue="rich"
        canOpenPreview={false}
        canShowMarkdownPreview
        canShowMarkdownTableOfContents
        isMarkdownTableOfContentsDisabled={false}
        shouldShowMarkdownExportAction
        canExportMarkdownToPdf
        showMarkdownTableOfContents={false}
        canShowMarkdownFrontmatterToggle={false}
        markdownFrontmatterVisible={false}
        sideBySide={false}
        openFileState={{ canOpen: true }}
        onCopyPath={() => {}}
        onOpenDiffTargetFile={() => {}}
        onOpenPreview={() => {}}
        onOpenMarkdownPreview={() => {}}
        onToggleSideBySide={() => {}}
        onEditorToggleChange={() => {}}
        onToggleMarkdownTableOfContents={() => {}}
        onToggleMarkdownFrontmatter={() => {}}
        onExportMarkdownToPdf={() => {}}
        onReloadFromDisk={() => {}}
      />
      {dirty ? (
        <ExternalFileChangeBanner
          file={{ ...shown, externalMutation: 'changed' }}
          currentContent="draft"
          reloadContent={() => {}}
        />
      ) : null}
    </div>
  )
}

/** Fixtures share one page; each starts with no reload running and no paused roots. */
function resetReloadState(): void {
  resetEditorReloadInFlight()
  __resetLocalWatchPauseStoreForTests()
}

function reloadButton(frame: HTMLElement): HTMLElement | null {
  return frame.querySelector<HTMLElement>('button[aria-label^="Reload from Disk"]')
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/** The always-on reload icon, left of the view-mode toggle, as in the common in-sync case. */
export const inSync = defineFixture({
  width: 900,
  store,
  setup: resetReloadState,
  render: () => <Header />
})

/** Hover tooltip while main reports the folder's watcher paused. */
export const pausedTooltip = defineFixture({
  width: 900,
  store,
  setup: () => {
    resetReloadState()
    noteLocalWatchRootHeld(ROOT)
    applyLocalWatchPausedPayload({ worktreePath: ROOT, paused: true })
  },
  render: () => (
    <div className="pb-10">
      <Header />
    </div>
  ),
  interact: async (frame) => {
    const button = reloadButton(frame)
    button?.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' }))
    button?.focus()
    await wait(1500)
  }
})

/** A slow (e.g. SSH) read: the spinner appears after 200 ms. */
export const reloading = defineFixture({
  width: 900,
  store,
  setup: () => {
    resetReloadState()
    void runEditorReloadExclusive(file.id, () => new Promise(() => {}), { showSpinner: true })
  },
  render: () => <Header />,
  interact: async () => {
    await wait(350)
  }
})

/** Narrow split: the path truncates and every Markdown icon keeps its place. */
export const narrowPane = defineFixture({
  width: 440,
  store,
  setup: resetReloadState,
  render: () => <Header />
})

/** "…" menu: Reload from Disk in its own group after the file-location items. */
export const menu = defineFixture({
  width: 900,
  store,
  setup: resetReloadState,
  render: () => (
    <div className="pb-72">
      <Header />
    </div>
  ),
  interact: async (frame) => {
    const trigger = frame.querySelector<HTMLElement>('[data-editor-actions-trigger]')
    trigger?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await wait(300)
  }
})

/** Unsaved edits + a different disk: the click raises the existing amber banner. */
export const conflict = defineFixture({
  width: 900,
  setup: resetReloadState,
  store: { ...store, openFiles: [{ ...file, isDirty: true, externalMutation: 'changed' }] },
  render: () => <Header dirty />
})

/** A chat's file: its name alone, where its edits are, and what is wrong while they are stuck. */
const UPLOADS = '/Users/you/chat/agent-session-attachments'
const LONG = '2027 年第一季度新品发布会现场素材与嘉宾名单最终确认版（含修改意见）.md'
const mina: ChatFileWriter = { by: 'device', deviceId: 'd2', account: 'Mina', accountId: 'u2' }
const later = Number.MAX_SAFE_INTEGER

const chatFileStates: { name: string; dirty: boolean; status: ChatFileSaveStatus | null }[] = [
  { name: '发布清单.md', dirty: true, status: { state: 'saving' } },
  { name: '发布清单.md', dirty: false, status: { state: 'saved' } },
  { name: '发布清单.md', dirty: false, status: { state: 'saved', merged: mina } },
  { name: LONG, dirty: true, status: { state: 'offline', retryAt: later } },
  { name: LONG, dirty: true, status: { state: 'conflict', revision: 3, by: mina } },
  { name: LONG, dirty: true, status: { state: 'conflict', revision: 3, by: { by: 'outside' } } },
  { name: LONG, dirty: true, status: { state: 'failed', reason: 'disk', retryAt: later } },
  { name: LONG, dirty: true, status: { state: 'failed', reason: 'access', retryAt: later } },
  { name: LONG, dirty: true, status: { state: 'deleted' } },
  { name: LONG, dirty: true, status: { state: 'deleted', unrestorable: true } }
]

const chatTabs = chatFileStates.map(({ name, dirty, status }, index) => {
  const path = `${UPLOADS}/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e${String(index).padStart(2, '0')}/${name}`
  const file: OpenFile = {
    id: path,
    filePath: path,
    relativePath: name,
    worktreeId: 'wt-gtm',
    language: 'markdown',
    isDirty: dirty,
    mode: 'edit'
  }
  return { file, status }
})

const setChatFileStates = (): void => {
  Object.assign(window.api.fs, { isChatAttachmentStoreFile: async () => true })
  chatTabs.forEach(({ file, status }) => setChatFileSaveStatus(file, status))
}

const saves = (width: number, language: 'en' | 'zh'): ComponentFixture =>
  defineFixture({
    width,
    store: {
      ...store,
      openFiles: chatTabs.map(({ file }) => file),
      editorDrafts: Object.fromEntries(
        chatTabs.map(({ file }) => [file.id, '- [x] 确认场地和时间'])
      )
    },
    setup: setChatFileStates,
    interact: () => setRendererUiLanguage(language),
    render: () => (
      <div className="flex flex-col gap-4 p-3">
        {chatTabs.map(({ file }) => (
          <div key={file.id} className="overflow-hidden rounded-lg border border-border">
            <Header of={file} />
            <ChatFileNotice file={file} reloadContent={() => {}} />
          </div>
        ))}
      </div>
    )
  })

export const chatFileChinese = saves(760, 'zh')
export const chatFileEnglish = saves(760, 'en')
export const chatFileNarrowChinese = saves(400, 'zh')
export const chatFileNarrowEnglish = saves(400, 'en')
