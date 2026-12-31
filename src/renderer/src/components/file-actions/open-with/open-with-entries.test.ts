// @vitest-environment happy-dom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import { documentPlugin } from '@/store/plugins/file-editors/document-plugin.test-fixture'
import { useCustomEditorViewStore } from '@/store/plugins/file-editors/custom-editor-view-store'
import { useOpenWithAskStore } from '@/store/plugins/file-editors/open-with-ask'
import { callRuntimeRpc } from '@/runtime/rpc/calls/runtime-rpc-call'
import { runtimeEnvironmentSupportsCapability } from '@/runtime/rpc/compatibility/runtime-capability-proof'
import { openLocalDocuments } from '@/components/floating-terminal/workspace/open-document-in-floating-workspace'
import { navigateBrowserPageToUrl } from '@/components/browser-pane/navigate/navigate-browser-page-url'
import { useSourceControlNoteOpening } from '@/components/right-sidebar/source-control/notes/use-note-opening'
import { CHAT_FILE_EDIT_CAPABILITY } from '#shared/agent-session/capabilities/chat-file-capabilities'
import { openQuickOpenFile } from '../quick-open/quick-open-file-navigation'

vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: vi.fn()
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runtimeEnvironmentSupportsCapability: vi.fn(async () => true)
}))

const worktree = (hostId: 'local' | 'runtime:env') => {
  // oxlint-disable-next-line typescript/no-explicit-any -- a partial catalog; the opens read only its owner and path.
  const catalog: any = {
    repos: [{ id: 'repo', path: '/repo', executionHostId: hostId }],
    worktreesByRepo: { repo: [{ id: 'wt-1', repoId: 'repo', path: '/repo', hostId }] },
    runtimeEnvironmentCatalogHydrated: true
  }
  useAppStore.setState(catalog)
}
const picks = () => useCustomEditorViewStore.getState().choices
const answer = (choice: string | null) =>
  act(async () => useOpenWithAskStore.getState().asks[0]?.answer(choice))
const asked = () =>
  vi.waitFor(() => expect(useOpenWithAskStore.getState().asks.length).toBeGreaterThan(0))

beforeEach(() => {
  const notebooks = (id: string) => {
    const plugin = documentPlugin(id)
    const customEditors = plugin.customEditors?.map((editor) => ({
      ...editor,
      filenames: ['plan.ipynb']
    }))
    return { ...plugin, customEditors }
  }
  usePluginPanelsStore.getState().setPlugins([notebooks('word'), notebooks('office')])
  vi.stubGlobal('api', { fs: { stat: async () => ({ isDirectory: false, size: 1, mtime: 0 }) } })
})
afterEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useOpenWithAskStore.setState({ asks: [] })
  useCustomEditorViewStore.setState({ choices: {} })
  vi.unstubAllGlobals()
})

it.each([
  ['read-only while its computer takes no edits', false, true],
  ['read-only while its chat holds no original of it', true, false],
  ['to edit once its computer takes edits', true, true]
])("opens another computer's chat file from Quick Open %s", async (_how, offered, kept) => {
  const takesEdits = offered && kept
  vi.mocked(runtimeEnvironmentSupportsCapability).mockImplementation(
    async (_environmentId, capability) => offered || capability !== CHAT_FILE_EDIT_CAPABILITY
  )
  worktree('runtime:env')
  const chatFile = '/data/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/notes.md'
  vi.mocked(callRuntimeRpc).mockImplementation(async (_target, method, params) => {
    if (method === 'agentSessionAttachment.versions') {
      const sent = { revision: 1, by: { by: 'host' }, at: 1, size: 1, current: true }
      return { versions: kept ? [sent] : [] }
    }
    const absolutePath = Reflect.get(Object(params), 'pathText')
    return {
      exists: true,
      isDirectory: false,
      absolutePath,
      relativePath: null,
      openTarget: { kind: 'absolute-file', absolutePath, grantId: 'grant' }
    }
  })
  for (const path of [chatFile, '/data/notes.md']) {
    await openQuickOpenFile(path, 'wt-1', '/repo', { pathQuery: path })
  }
  const files = useAppStore.getState().openFiles
  expect(files.map(({ filePath, readOnly }) => [filePath, readOnly === true])).toEqual([
    [chatFile, !takesEdits],
    ['/data/notes.md', false]
  ])
  expect(runtimeEnvironmentSupportsCapability).toHaveBeenCalled()
})

it('leaves the floating workspace off until a document really opens in it', async () => {
  const updateSettings = vi.fn(async () => {})
  useAppStore.setState({ updateSettings })
  const document = { filePath: '/saved/plan.docx', relativePath: '/saved/plan.docx' }
  const canceled = openLocalDocuments([document])
  await asked()
  await answer(null)
  await canceled
  expect(updateSettings).not.toHaveBeenCalled()

  const opened = openLocalDocuments([document])
  await asked()
  await answer('acme.word/word')
  await opened
  expect(updateSettings).toHaveBeenCalledExactlyOnceWith({ floatingTerminalEnabled: true })
  expect(Object.values(picks())).toEqual(['acme.word/word'])
})

it("asks for a review note's file that no diff lists, and shows the plugin picked", async () => {
  worktree('local')
  const { result } = renderHook(() =>
    useSourceControlNoteOpening({
      activeWorktreeId: 'wt-1',
      worktreePath: '/repo',
      entries: [],
      branchEntries: [],
      branchSummary: null,
      handleOpenDiff: () => {},
      openCommittedDiff: () => {},
      sourceControlRef: { current: null }
    })
  )
  const note = {
    id: 'note',
    worktreeId: 'wt-1',
    filePath: 'plan.docx',
    lineNumber: 1,
    body: '',
    createdAt: 0,
    side: 'modified' as const
  }
  act(() => result.current.handleOpenComment(note))
  await asked()
  expect(picks()).toEqual({})
  await answer('acme.word/word')
  await vi.waitFor(() => expect(picks()).toEqual({ '/repo/plan.docx': 'acme.word/word' }))
  expect(useAppStore.getState().editorViewMode['/repo/plan.docx']).not.toBe('changes')
})

it('asks for a file address typed in the browser, and a cancel leaves the browser showing', async () => {
  worktree('local')
  useAppStore.setState({ activeTabTypeByWorktree: { 'wt-1': 'browser' } })
  const setUrl = vi.fn()
  const go = () =>
    navigateBrowserPageToUrl({
      url: 'file:///repo/plan.ipynb',
      browserTabId: 'page',
      worktreeId: 'wt-1',
      activeLoadFailureRef: { current: null },
      lastKnownWebviewUrlRef: { current: null },
      recoveryNavigationValidationRef: { current: null },
      webviewRef: { current: null },
      onSetUrlRef: { current: setUrl },
      onUpdatePageStateRef: { current: () => {} },
      setAddressBarValue: () => {},
      setResourceNotice: () => {},
      focusWebviewNow: () => true
    })
  go()
  await asked()
  await answer(null)
  expect(picks()).toEqual({})
  expect(useAppStore.getState().activeTabTypeByWorktree['wt-1']).toBe('browser')

  go()
  await asked()
  await answer('acme.office/office')
  await vi.waitFor(() => expect(picks()).toEqual({ '/repo/plan.ipynb': 'acme.office/office' }))
  expect(setUrl).not.toHaveBeenCalled()
})
