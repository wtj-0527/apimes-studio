import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { PATH_OUTSIDE_ALLOWED_DIRECTORIES } from '../../../../../../shared/file-access/local-file-access'
import { documentPlugin } from '@/store/plugins/file-editors/document-plugin.test-fixture'
import { useOpenWithAskStore } from '@/store/plugins/file-editors/open-with-ask'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { statUserOpenedPath } from '@/lib/files/access/user-opened-local-path'
import { resolveHostWorkspaceFile } from '@/lib/files/open/terminal-host-workspace-file'
import { resolveKnownWorktreeRootPathLink } from './terminal-worktree-path-link'
import { openDetectedFolder } from './terminal-folder-open'
import { openTerminalHtmlFileInBrowser } from './terminal-file-link-browser-open'
import { openLinkedFileInEditor } from './terminal-file-link-editor-open'
import {
  downloadAndOpenRemoteTerminalFile,
  downloadRemoteTerminalFile
} from './terminal-remote-file-download-open'
import { openDetectedFilePath } from './terminal-file-open-routing'

vi.mock('@/lib/files/access/user-opened-local-path', () => ({ statUserOpenedPath: vi.fn() }))
vi.mock('@/lib/files/open/terminal-host-workspace-file', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return { ...actual, resolveHostWorkspaceFile: vi.fn(async () => null) }
})
vi.mock('./terminal-worktree-path-link', async (orig) => {
  const actual = await orig<Record<string, unknown>>()
  return { ...actual, resolveKnownWorktreeRootPathLink: vi.fn(() => null) }
})
vi.mock('./terminal-folder-open', () => ({ openDetectedFolder: vi.fn(async () => undefined) }))
vi.mock('./terminal-file-link-browser-open', () => ({
  openTerminalHtmlFileInBrowser: vi.fn(() => true)
}))
vi.mock('./terminal-file-link-editor-open', () => ({
  isExplicitEditorScopeKept: vi.fn(() => true),
  openLinkedFileInEditor: vi.fn(() => 'tab-1')
}))
vi.mock('./terminal-remote-file-download-open', () => ({
  downloadAndOpenRemoteTerminalFile: vi.fn(async () => true),
  downloadRemoteTerminalFile: vi.fn(async () => true),
  downloadRemoteTerminalFolder: vi.fn(async () => true)
}))

const flush = async (): Promise<void> => {
  await Promise.resolve()
  await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
}

const initialState = useAppStore.getState()

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('window', { location: new URL('file:///index.html'), api: {} })
  usePluginPanelsStore.getState().setPlugins([])
  useAppStore.setState({
    ...initialState,
    folderWorkspaces: [
      makeFolderWorkspace({ id: 'fw-cos', name: 'CoS', folderPath: '/bots/cos' }),
      makeFolderWorkspace({
        id: 'fw-remote',
        name: 'Remote CoS',
        folderPath: '/srv/bots/cos',
        executionHostId: 'runtime:paired-studio'
      })
    ]
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  useAppStore.setState(initialState)
})

describe('openDetectedFilePath confineTo invariants', () => {
  it('skips worktree-root switching and host cross-workspace resolution, refusing outside-worktree errors', async () => {
    vi.mocked(statUserOpenedPath).mockRejectedValue(new Error(PATH_OUTSIDE_ALLOWED_DIRECTORIES))
    const onContainmentRefused = vi.fn()
    const onOpenFailure = vi.fn()

    openDetectedFilePath('/srv/bots/cos/link.html', null, null, {
      worktreeId: 'folder:fw-remote',
      worktreePath: '/srv/bots/cos',
      runtimeEnvironmentId: 'paired-studio',
      confineTo: { worktreeId: 'folder:fw-remote', worktreePath: '/srv/bots/cos' },
      onContainmentRefused,
      onOpenFailure
    })
    await flush()

    expect(resolveKnownWorktreeRootPathLink).not.toHaveBeenCalled()
    expect(resolveHostWorkspaceFile).not.toHaveBeenCalled()
    expect(onContainmentRefused).toHaveBeenCalledWith('outside-worktree')
    expect(onOpenFailure).not.toHaveBeenCalled()
    expect(openTerminalHtmlFileInBrowser).not.toHaveBeenCalled()
    expect(openLinkedFileInEditor).not.toHaveBeenCalled()
    expect(downloadRemoteTerminalFile).not.toHaveBeenCalled()
    expect(downloadAndOpenRemoteTerminalFile).not.toHaveBeenCalled()
  })

  it('refuses symlink escapes and directories before downloadOnly, folder, browser, or editor routes', async () => {
    const onContainmentRefused = vi.fn()

    vi.mocked(statUserOpenedPath).mockResolvedValueOnce({
      isDirectory: false,
      escapesWorktree: true
    })
    openDetectedFilePath('/bots/cos/symlink.html', null, null, {
      worktreeId: 'folder:fw-cos',
      worktreePath: '/bots/cos',
      runtimeEnvironmentId: null,
      confineTo: { worktreeId: 'folder:fw-cos', worktreePath: '/bots/cos' },
      downloadOnly: true,
      onContainmentRefused
    })
    await flush()

    vi.mocked(statUserOpenedPath).mockResolvedValueOnce({
      isDirectory: true,
      escapesWorktree: false
    })
    openDetectedFilePath('/bots/cos/subdir', null, null, {
      worktreeId: 'folder:fw-cos',
      worktreePath: '/bots/cos',
      runtimeEnvironmentId: null,
      confineTo: { worktreeId: 'folder:fw-cos', worktreePath: '/bots/cos' },
      onContainmentRefused
    })
    await flush()

    expect(onContainmentRefused).toHaveBeenNthCalledWith(1, 'outside-worktree')
    expect(onContainmentRefused).toHaveBeenNthCalledWith(2, 'is-directory')
    expect(downloadRemoteTerminalFile).not.toHaveBeenCalled()
    expect(openDetectedFolder).not.toHaveBeenCalled()
    expect(openTerminalHtmlFileInBrowser).not.toHaveBeenCalled()
    expect(openLinkedFileInEditor).not.toHaveBeenCalled()
  })
})

describe('openDetectedFilePath clientFile', () => {
  // The paired host can hold another file at the same path; reading it would show the wrong document.
  it('opens this computer’s file from a paired chat, never the host’s at that path', async () => {
    vi.mocked(statUserOpenedPath).mockResolvedValue({ isDirectory: false, escapesWorktree: false })
    openDetectedFilePath('/srv/bots/cos/report.docx', null, null, {
      worktreeId: 'folder:fw-remote',
      worktreePath: '/srv/bots/cos',
      runtimeEnvironmentId: 'paired-studio',
      explicitDestination: 'editor',
      clientFile: true
    })
    await flush()

    expect(resolveHostWorkspaceFile).not.toHaveBeenCalled()
    expect(vi.mocked(statUserOpenedPath).mock.calls[0]?.[0].target).toEqual({ kind: 'local' })
    expect(vi.mocked(openLinkedFileInEditor).mock.calls[0]?.[0]).toMatchObject({
      filePath: '/srv/bots/cos/report.docx',
      relativePath: '/srv/bots/cos/report.docx',
      worktreeId: 'folder:fw-remote',
      runtimeEnvironmentId: null,
      readOnly: true
    })
  })

  it('keeps the file editable in a workspace on this computer', async () => {
    vi.mocked(statUserOpenedPath).mockResolvedValue({ isDirectory: false, escapesWorktree: false })
    openDetectedFilePath('/Users/me/Downloads/report.docx', null, null, {
      worktreeId: 'folder:fw-cos',
      worktreePath: '/bots/cos',
      runtimeEnvironmentId: null,
      explicitDestination: 'editor',
      clientFile: true
    })
    await flush()

    const file = vi.mocked(openLinkedFileInEditor).mock.calls[0]?.[0]
    expect(file).toMatchObject({ relativePath: '/Users/me/Downloads/report.docx' })
    expect(file).not.toHaveProperty('readOnly')
  })
})

it('asks for a link too once two plugins take its file, and an answer to an older click opens nothing', async () => {
  vi.mocked(statUserOpenedPath).mockResolvedValue({ isDirectory: false, escapesWorktree: false })
  usePluginPanelsStore.getState().setPlugins(['word', 'office'].map(documentPlugin))
  const click = async (customEditor?: string): Promise<void> => {
    openDetectedFilePath('/bots/cos/report.docx', null, null, {
      worktreeId: 'folder:fw-cos',
      worktreePath: '/bots/cos',
      runtimeEnvironmentId: null,
      explicitDestination: 'editor',
      customEditor
    })
    await flush()
  }
  const asks = () => useOpenWithAskStore.getState().asks
  const openedWith = () =>
    vi.mocked(openLinkedFileInEditor).mock.calls.map((call) => call[2].customEditor)
  await click()
  await click()
  expect(openedWith()).toEqual([])
  asks()[0]?.answer('acme.word/word')
  asks()[0]?.answer('acme.office/office')
  await flush()
  expect(openedWith()).toEqual(['acme.office/office'])

  // The chat's file card already asked.
  await click('acme.word/word')
  expect(asks()).toEqual([])
  expect(openedWith()).toEqual(['acme.office/office', 'acme.word/word'])
})
