import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createEditorTabsStore } from '../editor-slice-test-harness'
import { useCustomEditorViewStore } from '@/store/plugins/file-editors/custom-editor-view-store'
import { mayShareEditorBackingFile } from '../file-ids/editor-file-ids'
import { documentPlugin } from '@/store/plugins/file-editors/document-plugin.test-fixture'
import { useOpenWithAskStore } from '@/store/plugins/file-editors/open-with-ask'
import { usePluginPanelsStore } from '@/store/plugins/catalog/plugin-contribution-catalog'
import type { OpenFile } from '../types/open-file'
import type { OpenFileOptions } from '../types/editor-files-slice'

beforeEach(() => {
  vi.stubGlobal('window', { location: new URL('file:///index.html'), api: {} })
  usePluginPanelsStore.getState().setPlugins([])
})
afterEach(() => vi.unstubAllGlobals())

type TabsStore = ReturnType<typeof createEditorTabsStore>
type EditOverrides = Partial<Omit<OpenFile, 'id' | 'isDirty' | 'filePath' | 'mode'>>

function openEdit(
  store: TabsStore,
  filePath: string,
  overrides: EditOverrides = {},
  options?: OpenFileOptions
): string {
  const result = store.getState().openFile(
    {
      filePath,
      relativePath: filePath,
      worktreeId: 'wt-1',
      language: 'typescript',
      mode: 'edit',
      ...overrides
    },
    options
  )
  expect(typeof result).toBe('string')
  if (typeof result !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  return result
}

it('folds local Windows slashes, drive case, UNC server case, and WSL aliases while keeping distinct names apart', () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
  const store = createEditorTabsStore()

  const driveId = openEdit(store, 'C:\\repo\\src\\app.ts', { relativePath: 'src/app.ts' })
  expect(openEdit(store, 'C:/repo/src/app.ts', { relativePath: 'src/app.ts' })).toBe(driveId)
  expect(openEdit(store, 'c:/repo/src/app.ts', { relativePath: 'src/app.ts' })).toBe(driveId)

  // Outside-project alias preserves the existing tab's path spelling for relativePath too.
  const externalId = openEdit(store, 'C:\\other\\notes.ts')
  expect(openEdit(store, 'C:/other/notes.ts')).toBe(externalId)
  expect(store.getState().openFiles.find((f) => f.id === externalId)?.relativePath).toBe(
    'C:\\other\\notes.ts'
  )

  const uncId = openEdit(store, '\\\\SERVER\\share\\src\\app.ts', { relativePath: 'src/app.ts' })
  expect(openEdit(store, '//server/share/src/app.ts', { relativePath: 'src/app.ts' })).toBe(uncId)
  expect(openEdit(store, '//SERVER/share/src/app.ts', { relativePath: 'src/app.ts' })).toBe(uncId)

  const wslId = openEdit(store, '\\\\wsl$\\Ubuntu\\home\\dev\\app.ts', { relativePath: 'app.ts' })
  expect(
    openEdit(store, '\\\\wsl.localhost\\Ubuntu\\home\\dev\\app.ts', { relativePath: 'app.ts' })
  ).toBe(wslId)

  // Case-sensitive dirs, NTFS NFC/NFD, and POSIX literal backslashes stay distinct.
  openEdit(store, 'C:/repo/src/App.ts', { relativePath: 'src/App.ts' })
  openEdit(store, 'C:/repo/src/caf\u00e9.ts', { relativePath: 'src/caf\u00e9.ts' })
  openEdit(store, 'C:/repo/src/cafe\u0301.ts', { relativePath: 'src/cafe\u0301.ts' })
  openEdit(store, '/posix/a\\b.ts', { relativePath: 'a\\b.ts' })
  openEdit(store, '/posix/a/b.ts', { relativePath: 'a/b.ts' })

  expect(store.getState().openFiles.map((file) => file.filePath)).toEqual([
    'C:\\repo\\src\\app.ts',
    'C:\\other\\notes.ts',
    '\\\\SERVER\\share\\src\\app.ts',
    '\\\\wsl$\\Ubuntu\\home\\dev\\app.ts',
    'C:/repo/src/App.ts',
    'C:/repo/src/caf\u00e9.ts',
    'C:/repo/src/cafe\u0301.ts',
    '/posix/a\\b.ts',
    '/posix/a/b.ts'
  ])
})

it('treats equivalent Windows path spellings as shared backing files without collapsing POSIX or cross-host paths', () => {
  vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
  const makeFile = (overrides: Partial<OpenFile> & { filePath: string }): OpenFile => ({
    id: overrides.filePath,
    relativePath: overrides.filePath,
    worktreeId: 'wt-1',
    language: 'markdown',
    isDirty: false,
    mode: 'edit',
    ...overrides
  })

  expect(
    mayShareEditorBackingFile(
      makeFile({ filePath: 'C:\\tmp\\untitled.md' }),
      makeFile({ filePath: 'c:/tmp/untitled.md', worktreeId: 'wt-2' })
    )
  ).toBe(true)
  expect(
    mayShareEditorBackingFile(
      makeFile({ filePath: '//SERVER/share/untitled.md' }),
      makeFile({ filePath: '//server/share/untitled.md', worktreeId: 'wt-2' })
    )
  ).toBe(true)
  expect(
    mayShareEditorBackingFile(
      makeFile({ filePath: '/posix/a\\b.md' }),
      makeFile({ filePath: '/posix/a/b.md', worktreeId: 'wt-2' })
    )
  ).toBe(false)
  expect(
    mayShareEditorBackingFile(
      makeFile({ filePath: 'C:\\tmp\\untitled.md' }),
      makeFile({ filePath: 'C:/tmp/untitled.md', externalSshTargetId: 'ssh-win' })
    )
  ).toBe(true)
  expect(
    mayShareEditorBackingFile(
      makeFile({ filePath: 'C:\\tmp\\untitled.md', externalSshTargetId: 'ssh-a' }),
      makeFile({ filePath: 'C:/tmp/untitled.md', externalSshTargetId: 'ssh-b' })
    )
  ).toBe(false)
})

it("gives a plugin pick to that one open tab, never to the file's next one", () => {
  const store = createEditorTabsStore()
  const pick = (id: string) => useCustomEditorViewStore.getState().choices[id]
  const id = openEdit(store, '/repo/a.docx', {}, { customEditor: 'acme.word/word' })
  expect(pick(id)).toBe('acme.word/word')
  openEdit(store, '/repo/a.docx')
  expect(pick(id)).toBe('acme.word/word')
  openEdit(store, '/repo/a.docx', {}, { customEditor: 'other.word/word' })
  expect(pick(id)).toBe('other.word/word')
  store.setState({ openFiles: [] })
  expect(pick(openEdit(store, '/repo/a.docx'))).toBeUndefined()
})

it('asks on every open the user makes once two plugins take the file, and never on a restore', async () => {
  const store = createEditorTabsStore()
  const setPlugins = (...ids: string[]) =>
    usePluginPanelsStore.getState().setPlugins(ids.map(documentPlugin))
  const open = () =>
    store.getState().openFile({
      filePath: '/repo/plan.docx',
      relativePath: 'plan.docx',
      worktreeId: 'wt-1',
      language: 'plaintext',
      mode: 'edit'
    })
  const answer = (choice: string | null) => useOpenWithAskStore.getState().asks[0]?.answer(choice)
  setPlugins('word')
  expect(typeof open()).toBe('string')
  store.setState({ openFiles: [] })

  setPlugins('word', 'office')
  const canceled = open()
  answer(null)
  expect(await canceled).toBeUndefined()
  expect(store.getState().openFiles).toEqual([])
  for (const choice of ['acme.word/word', 'acme.office/office']) {
    const opened = open()
    answer(choice)
    const id = String(await opened)
    expect(useCustomEditorViewStore.getState().choices[id]).toBe(choice)
  }
  openEdit(store, '/repo/new.docx', {}, { newlyCreated: true })
  const [closed] = store.getState().openFiles
  const { id: _id, isDirty: _isDirty, ...snapshot } = { ...closed!, filePath: '/repo/other.docx' }
  store.setState({ recentlyClosedEditorTabsByWorktree: { 'wt-1': [snapshot] } })
  expect(store.getState().reopenClosedEditorTab('wt-1')).toBe(true)
  expect(store.getState().openFiles.map(({ filePath }) => filePath)).toContain('/repo/other.docx')
  expect(useOpenWithAskStore.getState().asks).toEqual([])
})
