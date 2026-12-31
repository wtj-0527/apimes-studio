import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { requestEditorFileSave } from '@/lib/editor/autosave/editor-autosave'
import { attachEditorAutosaveController } from '../../autosave/editor-autosave-controller'
import { insertRichMarkdownImageFromPath } from '../../rich-markdown/images/rich-markdown-image-insert'
import { hasUnsavedChatOriginalEdits } from '../originals/chat-original-copy'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { createEditorSaveQueue } from './editor-save-queue'
import type { EditorSaveQueue } from './editor-save-queue-contract'
import { __clearSelfWriteRegistryForTests } from '@/lib/editor/external-changes/editor-self-write-registry'
import { layoutApplyTestTransport } from '@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture'
import { drawTabsFromMain } from '@/store/slices/tabs/tabs-drawn-from-main.test-fixture'
import {
  createEditorStore,
  createFakeEditorDisk,
  stubEditorWindowWithDisk,
  withLoadedBaselines,
  type FakeEditorDisk
} from '../../autosave/editor-autosave-controller-test-fixture'

vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined,
  getConnectionId: () => null
}))

// Main moves a saved chat file's tab to the copy, and answers later.
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal())
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)

const PATH = '/repo/a.ts'

function tab(id: string, patch: Partial<OpenFile> = {}): OpenFile {
  return {
    id,
    filePath: PATH,
    relativePath: 'a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...patch
  }
}

function holdNextWrite(disk: FakeEditorDisk): () => void {
  let release = (): void => {}
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  // The first held write has no prior write to conflict with.
  disk.fs.writeFile.mockImplementationOnce(
    async ({ filePath, content }: { filePath: string; content: string }) => {
      await gate
      disk.files.set(filePath, content)
      return { ok: true }
    }
  )
  return release
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

describe('editor save queue: one running and one queued save per record', () => {
  let disk: FakeEditorDisk
  let store: ReturnType<typeof createEditorStore>
  let queue: EditorSaveQueue

  const edit = (id: string, text: string): void => {
    store.getState().setEditorDraft(id, text)
    store.getState().markFileDirty(id, true)
  }
  const file = (id: string): OpenFile => {
    const found = store.getState().openFiles.find((openFile) => openFile.id === id)
    if (!found) {
      throw new Error(`no tab ${id}`)
    }
    return found
  }
  const writtenContents = (): string[] => disk.fs.writeFile.mock.calls.map(([args]) => args.content)

  beforeEach(() => {
    disk = stubEditorWindowWithDisk(createFakeEditorDisk({ [PATH]: '' }))
    store = createEditorStore()
    store.setState({ openFiles: [tab('a')] })
    withLoadedBaselines(store, disk)
    queue = createEditorSaveQueue(store)
  })

  afterEach(() => {
    queue.dispose()
    __clearSelfWriteRegistryForTests()
    vi.unstubAllGlobals()
  })

  it('coalesces requests behind a running save into one save of the latest text', async () => {
    edit('a', 'a')
    const release = holdNextWrite(disk)
    const first = queue.queueSave(file('a'), 'a')
    await flush()
    edit('a', 'ab')
    const second = queue.queueSave(file('a'), 'ab', 'autosave')
    edit('a', 'abc')
    const third = queue.queueSave(file('a'), 'abc')
    expect(third).toBe(second)

    release()
    expect(await Promise.all([first, second, third])).toEqual(['written', 'written', 'written'])
    expect(writtenContents()).toEqual(['a', 'abc'])
    expect(disk.files.get(PATH)).toBe('abc')
    expect(file('a').isDirty).toBe(false)
  })

  it('serializes two tabs writing one file (edit + unstaged diff)', async () => {
    store.setState({
      openFiles: [
        ...store.getState().openFiles,
        tab('diff', { mode: 'diff', diffSource: 'unstaged' })
      ]
    })
    withLoadedBaselines(store, disk)
    edit('a', 'from edit')
    edit('diff', 'from diff')
    const release = holdNextWrite(disk)
    const editSave = queue.queueSave(file('a'), 'from edit')
    await flush()
    const diffSave = queue.queueSave(file('diff'), 'from diff')
    await flush()
    expect(disk.fs.writeFile).toHaveBeenCalledTimes(1)

    release()
    expect(await editSave).toBe('written')
    expect(await diffSave).toBe('blocked-stale')
    expect(disk.files.get(PATH)).toBe('from edit')
  })

  it('settle (rename, delete, hot exit) drains the running and queued saves, cancelling neither', async () => {
    edit('a', 'a')
    const release = holdNextWrite(disk)
    const first = queue.queueSave(file('a'), 'a')
    await flush()
    edit('a', 'ab')
    const queued = queue.queueSave(file('a'), 'ab')
    let settled = false
    const settle = queue.settleFileSaves('a').then(() => {
      settled = true
    })
    await flush()
    expect(settled).toBe(false)

    release()
    await settle
    expect(await first).toBe('written')
    expect(await queued).toBe('written')
    expect(disk.files.get(PATH)).toBe('ab')
    expect(file('a').isDirty).toBe(false)
  })
})

describe('editor save queue: a file kept with a chat message', () => {
  const ORIGINAL = '/data/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/notes.md'
  const COPY = '/Users/me/Downloads/notes.md'
  let disk: FakeEditorDisk
  let store: ReturnType<typeof createEditorStore>
  let queue: EditorSaveQueue
  const startDownloadedFile = vi.fn()

  const file = (): OpenFile => store.getState().openFiles[0]

  beforeEach(() => {
    disk = createFakeEditorDisk({ [ORIGINAL]: 'as sent' })
    let received = ''
    Object.assign(disk.fs, {
      isChatAttachmentStoreFile: async () => true,
      startDownloadedFile,
      appendDownloadedFileChunk: async ({ contentBase64 }: { contentBase64: string }) => {
        received += atob(contentBase64)
      },
      finishDownloadedFile: async () => {
        disk.files.set(COPY, received)
        received = ''
        return { canceled: false, destinationPath: COPY }
      }
    })
    startDownloadedFile.mockReset()
    startDownloadedFile.mockResolvedValue({ canceled: false, transferId: 't' })
    stubEditorWindowWithDisk(disk)
    store = createEditorStore()
    store.setState({ openFiles: [tab('n', { filePath: ORIGINAL, relativePath: ORIGINAL })] })
    withLoadedBaselines(store, disk)
    store.getState().setEditorDraft('n', 'edited')
    store.getState().markFileDirty('n', true)
    queue = createEditorSaveQueue(store)
  })

  afterEach(() => {
    queue.dispose()
    __clearSelfWriteRegistryForTests()
    vi.unstubAllGlobals()
  })

  it('saves edits to a copy and leaves the original as it was sent', async () => {
    // A draft restored after a restart may not know what was on disk.
    store.getState().setLastKnownDiskSignature('n', undefined)
    expect(await queue.queueSave(file(), 'edited')).toBe('written')
    expect(disk.files.get(COPY)).toBe('edited')
    expect(disk.files.get(ORIGINAL)).toBe('as sent')
    expect(disk.fs.writeFile).not.toHaveBeenCalled()
    expect(file().isDirty).toBe(false)
  })

  it('keeps edits unsaved, and the original untouched, on autosave, restart or a cancelled copy', async () => {
    expect(await queue.queueSave(file(), 'edited', 'autosave')).toBe('failed')
    expect(await queue.queueSave(file(), 'edited', 'restart')).toBe('failed')
    expect(startDownloadedFile).not.toHaveBeenCalled()
    startDownloadedFile.mockResolvedValue({ canceled: true })
    await expect(queue.queueSave(file(), 'edited')).rejects.toThrow('canceled')
    expect(Object.fromEntries(disk.files)).toEqual({ [ORIGINAL]: 'as sent' })
    expect(file().isDirty).toBe(true)
  })

  it('says a chat file has unsaved edits from the first one until its copy is saved', async () => {
    expect(hasUnsavedChatOriginalEdits(file())).toBe(true)
    await queue.queueSave(file(), 'edited', 'autosave')
    startDownloadedFile.mockResolvedValueOnce({ canceled: true })
    await queue.queueSave(file(), 'edited').catch(() => {})
    expect(hasUnsavedChatOriginalEdits(file())).toBe(true)
    expect(hasUnsavedChatOriginalEdits({ ...file(), filePath: PATH })).toBe(false)
    expect(hasUnsavedChatOriginalEdits({ ...file(), readOnly: true })).toBe(false)
    await queue.queueSave(file(), 'edited')
    expect(hasUnsavedChatOriginalEdits(file())).toBe(false)
  })

  it.each([false, true])(
    'brings images added to the text along to the copy (typing meanwhile: %s)',
    async (typing) => {
      queue.dispose()
      const folder = ORIGINAL.replace('notes.md', '')
      const { worktreesByRepo, runtimeEnvironmentCatalogHydrated } = store.getState()
      useAppStore.setState({
        worktreesByRepo,
        runtimeEnvironmentCatalogHydrated
      })
      const main = await drawTabsFromMain(useAppStore)
      const opened = useAppStore.getState().openFile({
        filePath: ORIGINAL,
        relativePath: ORIGINAL,
        worktreeId: 'wt-1',
        language: 'markdown',
        mode: 'edit'
      })
      const id = String(opened)
      await main.settle()
      withLoadedBaselines(useAppStore, disk)
      const text = (shot: string, plan: string) =>
        [
          `![a](${shot}) ![web](https://example.com/shot.png) ![up](../shot.png)`,
          `<img src="${plan}" width="20">`,
          `![b][ref]`,
          `\`![](shot%201.png)\``,
          `[ref]: ${shot} "shot%201.png"`
        ].join('\n\n')
      const edited = text('shot%201.png', '%E5%9B%BE.png')
      const detach = attachEditorAutosaveController(useAppStore)
      try {
        useAppStore.getState().setEditorDraft(id, edited)
        useAppStore.getState().markFileDirty(id, true)
        startDownloadedFile.mockResolvedValueOnce({ canceled: true })
        await requestEditorFileSave({ fileId: id }).catch(() => {})

        startDownloadedFile.mockResolvedValue({
          canceled: false,
          transferId: 't',
          besideNames: { [`${folder}shot 1.png`]: 'shot 1 copy.png', [`${folder}图.png`]: '图.png' }
        })
        const { finishDownloadedFile } = window.api.fs
        Object.assign(disk.fs, {
          finishDownloadedFile: (args: { transferId: string }) => {
            // Typed while the copy is written.
            if (typing) {
              useAppStore.getState().setEditorDraft(id, `more ${edited}`)
            }
            return finishDownloadedFile(args)
          }
        })
        await requestEditorFileSave({ fileId: id })
        expect(startDownloadedFile).toHaveBeenLastCalledWith({
          suggestedName: 'notes.md',
          besideImages: [`${folder}shot 1.png`, `${folder}图.png`]
        })
        await main.settle()
        const written = text('shot%201%20copy.png', '%E5%9B%BE.png')
        expect(disk.files.get(COPY)).toBe(written)
        expect(disk.files.get(ORIGINAL)).toBe('as sent')
        expect(useAppStore.getState().openFiles).toMatchObject([
          {
            filePath: COPY,
            isDirty: typing,
            lastKnownDiskSignature: getWrittenContentDiskSignature(written)
          }
        ])
        expect(Object.values(useAppStore.getState().editorDrafts)).toEqual(
          typing ? [`more ${written}`] : []
        )
      } finally {
        detach()
        main.close()
        useAppStore.setState(useAppStore.getInitialState(), true)
      }
    }
  )

  // Paths of their own, since the window remembers what it was told about a path.
  const again = ORIGINAL.replace('0b6f2c1e', '1b6f2c1e')
  it.each([again, again.replace('agent-session', 'Agent-Session')])(
    'asks again before writing a file it took for an ordinary one: %s',
    async (filePath) => {
      const isChatAttachmentStoreFile = vi.fn(async () => false)
      Object.assign(disk.fs, { isChatAttachmentStoreFile })
      disk.files.clear()
      disk.files.set(filePath, 'as sent')
      store.setState({ openFiles: [tab('m', { filePath, relativePath: filePath })] })
      withLoadedBaselines(store, disk)
      store.getState().setEditorDraft('m', 'ordinary')
      store.getState().markFileDirty('m', true)
      hasUnsavedChatOriginalEdits(file())
      await flush()
      expect(await queue.queueSave(file(), 'ordinary')).toBe('written')
      expect(disk.files.get(filePath)).toBe('ordinary')

      // The chats' database came back.
      isChatAttachmentStoreFile.mockResolvedValue(true)
      store.getState().setEditorDraft('m', 'edited')
      store.getState().markFileDirty('m', true)
      expect(await queue.queueSave(file(), 'edited', 'autosave')).toBe('failed')
      expect(await queue.queueSave(file(), 'edited')).toBe('written')
      expect(disk.files.get(filePath)).toBe('ordinary')
      expect(disk.files.get(COPY)).toBe('edited')
    }
  )

  it.each(['autosave', 'user'] as const)(
    'leaves an original opened through a folder of another name as it was sent (%s)',
    async (trigger) => {
      const linked = `/${trigger}/linked/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/notes.md`
      const isChatAttachmentStoreFile = vi.fn(async () => true)
      Object.assign(disk.fs, { isChatAttachmentStoreFile })
      disk.files.clear()
      disk.files.set(linked, 'as sent')
      store.setState({ openFiles: [tab('m', { filePath: linked, relativePath: linked })] })
      withLoadedBaselines(store, disk)
      store.getState().setEditorDraft('m', 'edited')
      store.getState().markFileDirty('m', true)

      const saved = await queue.queueSave(file(), 'edited', trigger)
      expect(isChatAttachmentStoreFile).toHaveBeenCalledWith({ filePath: linked })
      expect(disk.files.get(linked)).toBe('as sent')
      expect(saved).toBe(trigger === 'user' ? 'written' : 'failed')
      expect(disk.files.get(COPY)).toBe(trigger === 'user' ? 'edited' : undefined)
      if (trigger === 'autosave') {
        expect(hasUnsavedChatOriginalEdits(file())).toBe(true)
      }
    }
  )

  it('leaves an image added to a saved document alone when its tab closes', async () => {
    queue.dispose()
    const notes = ORIGINAL.replace('0b6f2c1e', '2b6f2c1e')
    disk.files.set(notes, 'mine')
    const image = notes.replace('notes.md', 'shot.png')
    const called: string[] = []
    Object.assign(disk.fs, {
      isChatAttachmentStoreFile: async () => false,
      importExternalPaths: async () => ({
        results: [
          {
            sourcePath: '/pick/shot.png',
            status: 'imported',
            destPath: image,
            kind: 'file',
            renamed: false,
            version: { fileIds: '1:2:1:2', content: '3:4:3:4' }
          }
        ]
      })
    })
    const fs = new Proxy(disk.fs, {
      get: (target, name: string) => (args: unknown) => {
        called.push(name)
        const call: unknown = Reflect.get(target, name)
        return typeof call === 'function' ? call(args) : Promise.resolve()
      }
    })
    Object.assign(window, { api: { fs } })
    const { worktreesByRepo, runtimeEnvironmentCatalogHydrated } = store.getState()
    useAppStore.setState({ worktreesByRepo, runtimeEnvironmentCatalogHydrated })
    const main = await drawTabsFromMain(useAppStore)
    const id = String(
      useAppStore.getState().openFile({
        filePath: notes,
        relativePath: notes,
        worktreeId: 'wt-1',
        language: 'markdown',
        mode: 'edit'
      })
    )
    await main.settle()
    withLoadedBaselines(useAppStore, disk)
    const detach = attachEditorAutosaveController(useAppStore)
    const ranges = [{ from: 0, to: 0, requestOrder: 0 }]
    try {
      await insertRichMarkdownImageFromPath({
        editor: Object.create(null),
        filePath: notes,
        sourcePath: '/pick/shot.png',
        worktreeId: 'wt-1',
        // The place to insert goes away while the image is copied.
        getInsertionRange: () => ranges.shift() ?? null
      })
      expect(called).toContain('importExternalPaths')
      useAppStore.getState().setEditorDraft(id, '![](shot.png)')
      useAppStore.getState().markFileDirty(id, true)
      hasUnsavedChatOriginalEdits(useAppStore.getState().openFiles[0])
      await flush()
      await requestEditorFileSave({ fileId: id })
      expect(disk.files.get(notes)).toBe('![](shot.png)')
      called.length = 0
      useAppStore.getState().closeFile(id)
      await main.settle()
      expect(useAppStore.getState().openFiles).toEqual([])
      expect(called).toEqual([])
    } finally {
      detach()
      main.close()
      useAppStore.setState(useAppStore.getInitialState(), true)
    }
  })

  it.each(['the copy was written', 'main moved the tab'])(
    'keeps the tab on the original when an image was added while %s',
    async (when) => {
      queue.dispose()
      const { worktreesByRepo, runtimeEnvironmentCatalogHydrated } = store.getState()
      useAppStore.setState({ worktreesByRepo, runtimeEnvironmentCatalogHydrated })
      const main = await drawTabsFromMain(useAppStore)
      const id = String(
        useAppStore.getState().openFile({
          filePath: ORIGINAL,
          relativePath: ORIGINAL,
          worktreeId: 'wt-1',
          language: 'markdown',
          mode: 'edit'
        })
      )
      await main.settle()
      withLoadedBaselines(useAppStore, disk)
      const type = (text: string): void => {
        useAppStore.getState().setEditorDraft(id, text)
        useAppStore.getState().markFileDirty(id, true)
      }
      const { finishDownloadedFile } = window.api.fs
      const later = '![](a.png) ![](later.png)'
      const names = { 'a.png': 'a.png', 'later.png': 'later copy.png' }
      startDownloadedFile.mockImplementation(async ({ besideImages = [] }) => ({
        canceled: false,
        transferId: 't',
        besideNames: Object.fromEntries(
          besideImages.map((path: string) => [
            path,
            path.endsWith('later.png') ? names['later.png'] : names['a.png']
          ])
        )
      }))
      Object.assign(disk.fs, {
        finishDownloadedFile: (args: { transferId: string }) => {
          if (when === 'the copy was written') {
            type(later)
          }
          return finishDownloadedFile(args)
        }
      })
      const detach = attachEditorAutosaveController(useAppStore)
      try {
        type('![](a.png)')
        if (when === 'main moved the tab') {
          layoutApplyTestTransport.answerWith((command) => {
            if (command.type === 'renameEditorFiles') {
              layoutApplyTestTransport.answerWith('apply')
              type(later)
            }
            return 'apply'
          })
        }
        await requestEditorFileSave({ fileId: id })
        await main.settle()
        expect(disk.files.get(COPY)).toBe('![](a.png)')
        expect(useAppStore.getState().openFiles).toMatchObject([
          { id, filePath: ORIGINAL, isDirty: true }
        ])
        expect(hasUnsavedChatOriginalEdits(useAppStore.getState().openFiles[0])).toBe(true)
        expect(Object.values(useAppStore.getState().editorDrafts)).toEqual([later])

        Object.assign(disk.fs, { finishDownloadedFile })
        await requestEditorFileSave({ fileId: id })
        await main.settle()
        expect(disk.files.get(COPY)).toBe('![](a.png) ![](later%20copy.png)')
        expect(useAppStore.getState().openFiles).toMatchObject([{ filePath: COPY, isDirty: false }])
        expect(disk.files.get(ORIGINAL)).toBe('as sent')
      } finally {
        detach()
        main.close()
        useAppStore.setState(useAppStore.getInitialState(), true)
      }
    }
  )

  it('asks before a copy replaces characters it could not read', async () => {
    store.getState().setEditorDraft('n', 'caf\uFFFD')
    expect(await queue.queueSave(file(), 'caf\uFFFD')).toBe('not-utf8')
    expect(startDownloadedFile).not.toHaveBeenCalled()
    expect(file().isDirty).toBe(true)
    expect(await queue.queueSave(file(), 'caf\uFFFD', 'convert')).toBe('written')
  })

  it('keeps text typed while the copy replaced a file that is already open', async () => {
    queue.dispose()
    disk.files.set(COPY, 'older copy')
    const { worktreesByRepo, runtimeEnvironmentCatalogHydrated } = store.getState()
    useAppStore.setState({
      worktreesByRepo,
      runtimeEnvironmentCatalogHydrated,
      openFiles: [
        tab('n', { filePath: ORIGINAL, relativePath: ORIGINAL }),
        tab('copy', { filePath: COPY, relativePath: COPY })
      ]
    })
    withLoadedBaselines(useAppStore, disk)
    const type = (text: string): void => {
      useAppStore.getState().setEditorDraft('n', text)
      useAppStore.getState().markFileDirty('n', true)
    }
    type('mine')
    startDownloadedFile.mockImplementation(async () => {
      type('mine+later')
      return { canceled: false, transferId: 't' }
    })
    const detach = attachEditorAutosaveController(useAppStore)
    try {
      await requestEditorFileSave({ fileId: 'n' })
      expect(disk.files.get(COPY)).toBe('mine')
      expect(useAppStore.getState().editorDrafts.n).toBe('mine+later')
      expect(useAppStore.getState().openFiles.map(({ id, isDirty }) => [id, isDirty])).toEqual([
        ['n', true],
        ['copy', false]
      ])

      startDownloadedFile.mockResolvedValue({ canceled: false, transferId: 't' })
      await requestEditorFileSave({ fileId: 'n' })
      expect(disk.files.get(COPY)).toBe('mine+later')
      expect(useAppStore.getState().openFiles.map(({ id }) => id)).toEqual(['copy'])
    } finally {
      detach()
      useAppStore.setState(useAppStore.getInitialState(), true)
    }
  })
})
