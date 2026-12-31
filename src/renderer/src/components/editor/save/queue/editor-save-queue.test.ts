import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { requestEditorFileSave } from '@/lib/editor/autosave/editor-autosave'
import { attachEditorAutosaveController } from '../../autosave/editor-autosave-controller'
import { insertRichMarkdownImageFromPath } from '../../rich-markdown/images/rich-markdown-image-insert'
import { hasUnsavedChatOriginalEdits } from '../originals/chat-original-copy'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { chatFileSaveUnanswered } from '@/lib/files/access/chat-file-save-attempts'
import { chatFileSaveStatus, setChatFileSaveStatus } from '@/lib/files/access/chat-file-save-status'
import { savesIntoChatNow } from '@/lib/files/access/chat-store-file'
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

const chatHost = vi.hoisted(() => {
  /** Set for a chat on a paired computer that can't take edits yet. */
  const older: { host: string | null } = { host: null }
  /** Empty for a file the chat holds no original of. */
  const versions = vi.fn()
  const kept = {
    versions: [{ revision: 1, by: { by: 'host' }, at: 1, size: 7, current: true }]
  }
  versions.mockResolvedValue(kept)
  return { save: vi.fn(), older, versions }
})

vi.mock('@/app-shell/platform/paired-web-client-host', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPairedWebClientEnvironmentId: () => chatHost.older.host
}))
vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runtimeEnvironmentSupportsCapability: async () => false
}))

// Main moves a saved chat file's tab to the copy, and answers later.
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => {
  const { runtimeRpcClientWithLayoutApply } =
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  const client = runtimeRpcClientWithLayoutApply(
    await importOriginal<Parameters<typeof runtimeRpcClientWithLayoutApply>[0]>()
  )
  const callRuntimeRpc: typeof client.callRuntimeRpc = <TResult>(
    ...args: Parameters<typeof client.callRuntimeRpc>
  ): Promise<TResult> =>
    args[1] === 'agentSessionAttachment.saveVersion'
      ? chatHost.save(args[2])
      : args[1] === 'agentSessionAttachment.versions'
        ? chatHost.versions(args[2])
        : client.callRuntimeRpc<TResult>(...args)
  return { ...client, callRuntimeRpc }
})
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

const CHAT_FILE = '/data/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/notes.md'

describe('editor save queue: a chat file saved into its chat', () => {
  let disk: FakeEditorDisk
  let store: ReturnType<typeof createEditorStore>
  let queue: EditorSaveQueue
  const file = (): OpenFile => store.getState().openFiles[0]!
  const draft = (): string | undefined => store.getState().editorDrafts.n
  const type = (text: string): void => {
    store.getState().setEditorDraft('n', text)
    store.getState().markFileDirty('n', true)
  }
  const sent = (call: number): unknown => {
    const { contentBase64, ...rest } = chatHost.save.mock.calls[call]![0]
    return { ...rest, text: atob(contentBase64) }
  }

  const edits = (text: string) => ({
    content: new TextEncoder().encode(text),
    base: { signature: file().lastKnownDiskSignature! }
  })
  /** What all windows of one app share: its storage, and the locks each holds until it closes. */
  const sharedByWindows = () => {
    const kept = new Map<string, string>()
    const held = new Set<string>()
    vi.stubGlobal('localStorage', {
      get length() {
        return kept.size
      },
      key: (at: number) => [...kept.keys()][at] ?? null,
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => kept.set(key, value),
      removeItem: (key: string) => kept.delete(key)
    })
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: async (name: string, _: object, take: (lock: object | null) => unknown) => {
          const free = !held.has(name)
          held.add(name)
          return take(free ? { name } : null)
        }
      }
    })
    return { kept, closeWindows: () => held.clear() }
  }
  const openWindow = () => {
    vi.resetModules()
    return import('@/lib/files/access/chat-file-save-attempts')
  }

  beforeEach(async () => {
    disk = createFakeEditorDisk({ [CHAT_FILE]: 'as sent' })
    Object.assign(disk.fs, { isChatAttachmentStoreFile: async () => true })
    stubEditorWindowWithDisk(disk)
    store = createEditorStore()
    store.setState({ openFiles: [tab('n', { filePath: CHAT_FILE, relativePath: CHAT_FILE })] })
    withLoadedBaselines(store, disk)
    chatHost.save.mockReset()
    setChatFileSaveStatus(file(), null)
    await savesIntoChatNow(file())
    queue = createEditorSaveQueue(store)
    type('mine')
  })

  afterEach(() => {
    queue.dispose()
    __clearSelfWriteRegistryForTests()
    vi.unstubAllGlobals()
  })

  it('goes on from its own text when typed in while its save was merged, losing neither side', async () => {
    chatHost.save.mockImplementationOnce(async () => {
      type('mine, and more')
      return {
        status: 'saved',
        revision: 2,
        merged: { content: 'theirs\nmine', by: { by: 'host' } }
      }
    })
    expect(await queue.queueSave(file(), 'mine')).toBe('written')
    expect(draft()).toBe('mine, and more')
    expect(file().isDirty).toBe(true)

    const merged = 'theirs\nmine, and more'
    chatHost.save.mockResolvedValueOnce({
      status: 'saved',
      revision: 3,
      merged: { content: merged, by: { by: 'host' } }
    })
    expect(await queue.queueSave(file(), 'mine, and more', 'autosave')).toBe('written')
    expect(sent(1)).toEqual({
      path: CHAT_FILE,
      attempt: { key: expect.any(String), n: 2 },
      text: 'mine, and more',
      base: { signature: getWrittenContentDiskSignature('mine') }
    })
    expect(file()).toMatchObject({
      isDirty: false,
      lastKnownDiskSignature: getWrittenContentDiskSignature(merged)
    })
    expect(disk.fs.writeFile).not.toHaveBeenCalled()
  })

  it.each([
    ['conflict', { status: 'conflict', revision: 4, by: { by: 'host' } }, { overwrite: true }],
    ['deleted', { status: 'missing' }, { revive: true }]
  ])('keeps the edit, and sends nothing more by itself, after: %s', async (state, answer, word) => {
    chatHost.save.mockResolvedValue(answer)
    expect(await queue.queueSave(file(), 'mine', 'autosave')).toBe('blocked-stale')
    expect(chatFileSaveStatus(file())?.state).toBe(state)
    expect(draft()).toBe('mine')
    expect(file().isDirty).toBe(true)
    type('mine again')
    expect(await queue.queueSave(file(), 'mine again', 'autosave')).toBe('failed')
    expect(chatHost.save).toHaveBeenCalledTimes(1)

    // Only the person's word goes over what the chat has now.
    chatHost.save.mockResolvedValue({ status: 'saved', revision: 5 })
    expect(await queue.queueSave(file(), 'mine again', 'overwrite')).toBe('written')
    expect(sent(1)).toMatchObject({ text: 'mine again', ...word })
    expect(file().isDirty).toBe(false)
  })

  it('asks with the next save, also after a restart, what became of one whose answer was lost', async () => {
    const { kept, closeWindows } = sharedByWindows()
    chatHost.save.mockRejectedValueOnce(new Error('connection lost'))
    await expect(queue.queueSave(file(), 'mine')).rejects.toThrow('connection lost')
    expect(chatFileSaveUnanswered(file())).toBe(true)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what this app's own first save sent.
    const { key, n } = (sent(0) as { attempt: { key: string; n: number } }).attempt

    closeWindows()
    const restarted = await openWindow()
    // The tab got its draft back, and more is typed before the next save.
    restarted.noteChatFileTyping(file(), 'mine', 'mine 2')
    expect(restarted.chatFileSaveUnanswered(file())).toBe(true)

    chatHost.save.mockResolvedValue({ status: 'saved', revision: 5 })
    await restarted.saveOpenChatFile(file(), edits('mine 2'))
    expect(sent(1)).toMatchObject({ attempt: { key, n: n + 1, since: n - 1 } })
    expect(restarted.chatFileSaveUnanswered(file())).toBe(false)
    expect(kept.size).toBe(0)
  })

  it('counts each window’s edits of one file by themselves, and leaves the other’s record alone', async () => {
    const { kept } = sharedByWindows()
    const first = await openWindow()
    chatHost.save.mockRejectedValueOnce(new Error('connection lost'))
    await expect(first.saveOpenChatFile(file(), edits('mine'))).rejects.toThrow('connection lost')
    const left = [...kept]
    expect(left).toHaveLength(1)

    const other = await openWindow()
    chatHost.save.mockResolvedValue({ status: 'saved', revision: 5 })
    // Other words, then the very same: neither goes on from what the first window sent.
    for (const text of ['theirs', 'mine']) {
      other.noteChatFileTyping(file(), undefined, text)
      expect(other.chatFileSaveUnanswered(file())).toBe(false)
      await other.saveOpenChatFile(file(), edits(text))
    }
    const third = await openWindow()
    // This one was given the same draft, whose window is still open.
    third.noteChatFileTyping(file(), 'mine', 'mine 3')
    await third.saveOpenChatFile(file(), edits('mine 3'))
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: what this app's own saves sent.
    const attempts = [0, 1, 2, 3].map((call) => (sent(call) as { attempt: object }).attempt)
    expect(attempts.slice(1)).toEqual([
      { key: expect.any(String), n: 1 },
      { key: expect.any(String), n: 2 },
      // It can't tell what became of that window's save, and says so.
      { key: expect.any(String), n: 2, since: 0, lost: true }
    ])
    expect(new Set(attempts.map((attempt) => Reflect.get(attempt, 'key'))).size).toBe(3)
    expect([...kept]).toEqual(left)
  })

  it('keeps the edit while its computer is away, and never writes the file itself', async () => {
    chatHost.save.mockRejectedValue(new Error('Runtime environment is offline'))
    await expect(queue.queueSave(file(), 'mine', 'autosave')).rejects.toThrow('offline')
    expect(chatFileSaveStatus(file())?.state).toBe('offline')
    expect(draft()).toBe('mine')
    expect(file().isDirty).toBe(true)
    expect(Object.fromEntries(disk.files)).toEqual({ [CHAT_FILE]: 'as sent' })
  })
})

// Such as one opened through a link to the store, or kept by a computer that can't take edits yet.
describe('editor save queue: a chat file whose chat takes no edits here', () => {
  const ORIGINAL = '/data/linked/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/notes.md'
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

  it('never writes over a file whose chat has no safe copy of the original', async () => {
    const unkept = CHAT_FILE.replace('0b6f2c1e', '1c7f2c1e')
    chatHost.save.mockReset()
    chatHost.versions
      .mockResolvedValueOnce({ versions: [] })
      .mockResolvedValueOnce({ versions: [] })
    disk.files.set(unkept, 'as sent')
    store.setState({ openFiles: [tab('m', { filePath: unkept, relativePath: unkept })] })
    withLoadedBaselines(store, disk)
    store.getState().setEditorDraft('m', 'edited')
    store.getState().markFileDirty('m', true)
    expect(await savesIntoChatNow(file()!)).toBe(false)
    expect(await queue.queueSave(file(), 'edited', 'autosave')).toBe('failed')
    expect(await queue.queueSave(file(), 'edited')).toBe('written')
    expect(disk.files.get(COPY)).toBe('edited')
    expect(disk.files.get(unkept)).toBe('as sent')
    expect(chatHost.save).not.toHaveBeenCalled()
  })

  it('stops writing into a chat that lost its original, and keeps the edit for a copy', async () => {
    const lost = CHAT_FILE.replace('0b6f2c1e', '2d8f2c1e')
    disk.files.set(lost, 'as sent')
    store.setState({ openFiles: [tab('m', { filePath: lost, relativePath: lost })] })
    withLoadedBaselines(store, disk)
    store.getState().setEditorDraft('m', 'edited')
    store.getState().markFileDirty('m', true)
    expect(await savesIntoChatNow(file()!)).toBe(true)
    chatHost.save.mockReset()
    chatHost.save.mockRejectedValue(
      new Error(
        'This chat has no safe copy of the file as it was sent, so it can’t be changed here.'
      )
    )
    chatHost.versions
      .mockResolvedValueOnce({ versions: [] })
      .mockResolvedValueOnce({ versions: [] })
    await expect(queue.queueSave(file(), 'edited', 'autosave')).rejects.toThrow('safe copy')
    expect(file().isDirty).toBe(true)
    expect(await queue.queueSave(file(), 'edited')).toBe('written')
    expect(chatHost.save).toHaveBeenCalledTimes(1)
    expect(disk.files.get(COPY)).toBe('edited')
    expect(disk.files.get(lost)).toBe('as sent')
  })

  it('sends an older computer no edit it doesn’t know, and saves a copy instead', async () => {
    chatHost.older.host = 'older'
    chatHost.save.mockReset()
    try {
      disk.files.set(CHAT_FILE, 'as sent')
      store.setState({ openFiles: [tab('m', { filePath: CHAT_FILE, relativePath: CHAT_FILE })] })
      withLoadedBaselines(store, disk)
      store.getState().setEditorDraft('m', 'edited')
      store.getState().markFileDirty('m', true)
      expect(await queue.queueSave(file(), 'edited', 'autosave')).toBe('failed')
      expect(file().isDirty).toBe(true)
      expect(await queue.queueSave(file(), 'edited')).toBe('written')
      expect(disk.files.get(COPY)).toBe('edited')
      expect(disk.files.get(CHAT_FILE)).toBe('as sent')
      expect(chatHost.save).not.toHaveBeenCalled()
    } finally {
      chatHost.older.host = null
    }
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
  it.each([again])(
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
