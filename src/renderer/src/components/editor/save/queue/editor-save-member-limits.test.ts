// A team Member on somebody else's computer: their edits of a chat's files reach the chat however they
// are saved, and nothing else there is written by them. What this catches is lost edits, and such a write.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { publishBots, setBotHostListing } from '@/lib/bot-catalog-snapshot'
import { requestEditorFileSave } from '@/lib/editor/autosave/editor-autosave'
import { __clearSelfWriteRegistryForTests } from '@/lib/editor/external-changes/editor-self-write-registry'
import { noteChatFilesOf, saveChatFilesBeforeSending } from '@/lib/files/access/chat-file-flush'
import { savesIntoChatNow } from '@/lib/files/access/chat-store-file'
import { fileMemberReason } from '@/lib/workspace/ownership/bot-member-limit'
import { restoreChatFileVersion } from '@/runtime/files/chat-files/chat-file-client'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { createRuntimeEnvironmentSshSlice } from '@/store/slices/ssh/runtime-environment-ssh'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { makeTestBot } from '#shared/bots/core/bot.test-fixture'
import {
  APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT,
  type EditorSaveDirtyFilesDetail
} from '#shared/editor/saving/editor-save-events'
import { attachEditorAutosaveController } from '../../autosave/editor-autosave-controller'
import {
  createEditorStore,
  createFakeEditorDisk,
  stubEditorWindowWithDisk,
  withLoadedBaselines,
  type FakeEditorDisk
} from '../../autosave/editor-autosave-controller-test-fixture'

const host = vi.hoisted(() => ({
  takesEdits: true,
  saved: new Array<string>(),
  others: new Array<string>()
}))

vi.mock('@/runtime/rpc/compatibility/runtime-capability-proof', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  runtimeEnvironmentSupportsCapability: async () => host.takesEdits
}))
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  callRuntimeRpc: async (_: object, method: string, params: { contentBase64: string }) => {
    switch (method) {
      case 'agentSessionAttachment.versions':
        return { versions: [{ revision: 1, by: { by: 'host' }, at: 1, size: 7, current: true }] }
      case 'agentSessionAttachment.saveVersion':
        host.saved.push(atob(params.contentBase64))
        return { status: 'saved', revision: host.saved.length + 1 }
      case 'agentSessionAttachment.restoreVersion':
        return { status: 'saved', revision: 2 }
      default:
        host.others.push(method)
        return { ok: true }
    }
  }
}))

vi.mock('@/runtime/files/mutations/runtime-file-mutation-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  writeRuntimeFile: async () => {
    host.others.push('files.write')
    return { ok: true }
  }
}))

const HOST_ID = 'runtime:box'
const UPLOAD = '0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f'
const CHAT_FILE = `/data/agent-session-attachments/${UPLOAD}/notes.md`
const PLAIN_FILE = '/repo/notes.md'

let disk: FakeEditorDisk
let store: ReturnType<typeof createEditorStore>
let detach = (): void => {}
const file = (): OpenFile => store.getState().openFiles[0]!

function sharedWith(role: 'member' | 'admin'): void {
  setBotHostListing({ hosts: [{ hostId: HOST_ID, state: 'live' }], updateNeeded: [] })
  publishBots(
    [
      makeTestBot({
        shareViewer: { accountId: 'mate', role, ownerName: 'Ada', teammates: [], admins: ['Ada'] }
      })
    ],
    undefined,
    HOST_ID
  )
}

async function open(filePath: string): Promise<void> {
  disk = createFakeEditorDisk({ [filePath]: 'as sent' })
  stubEditorWindowWithDisk(disk)
  store = createEditorStore()
  store.setState({
    ...createRuntimeEnvironmentSshSlice(store.setState, store.getState, store),
    worktreesByRepo: {
      'repo-1': [makeWorktree({ id: 'wt-1', repoId: 'repo-1', path: '/repo', hostId: HOST_ID })]
    }
  })
  store.getState().openFile({
    filePath,
    relativePath: filePath === PLAIN_FILE ? 'notes.md' : filePath,
    worktreeId: 'wt-1',
    runtimeEnvironmentId: 'box',
    language: 'markdown',
    mode: 'edit'
  })
  withLoadedBaselines(store, disk)
  await savesIntoChatNow(file())
}

function type(text: string): void {
  store.getState().setEditorDraft(file().id, text)
  store.getState().markFileDirty(file().id, true)
}

const quit = (): Promise<void> =>
  new Promise((resolve, reject) =>
    window.dispatchEvent(
      new CustomEvent<EditorSaveDirtyFilesDetail>(APIMES_STUDIO_EDITOR_SAVE_DIRTY_FILES_EVENT, {
        detail: { claim: () => {}, resolve, reject: (message) => reject(new Error(message)) }
      })
    )
  )

const autosave = async (): Promise<void> => {
  await vi.advanceTimersByTimeAsync(5_000)
}
const manually = (): Promise<void> => requestEditorFileSave({ fileId: file().id })
const overwriting = (): Promise<void> =>
  requestEditorFileSave({ fileId: file().id, overwrite: true })
const beforeMessage = (): Promise<void> => {
  noteChatFilesOf('chat', [{ text: CHAT_FILE }, { text: PLAIN_FILE }])
  return saveChatFilesBeforeSending('chat')
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(host, { takesEdits: true, saved: [], others: [] })
  sharedWith('member')
})

afterEach(() => {
  detach()
  detach = () => {}
  setBotHostListing({ hosts: [], updateNeeded: [] })
  __clearSelfWriteRegistryForTests()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  ['by itself', autosave],
  ['by hand', manually],
  ['over a newer version', overwriting],
  ['before a message', beforeMessage],
  ['before a restart', quit]
])('saves a Member’s edit into the chat %s', async (_, save) => {
  await open(CHAT_FILE)
  detach = attachEditorAutosaveController(store)
  type('mine')
  await save()
  expect(host.saved).toEqual(['mine'])
  expect(file().isDirty).toBe(false)
  expect(fileMemberReason(store.getState(), file())).toBeNull()
  expect(host.others).toEqual([])
  expect(disk.fs.writeFile).not.toHaveBeenCalled()
})

it('saves a draft that came back with a restart, and edits of a restored version', async () => {
  await open(CHAT_FILE)
  type('from before')
  detach = attachEditorAutosaveController(store)
  await autosave()
  expect(host.saved).toEqual(['from before'])

  const target = { kind: 'environment', environmentId: 'box' } as const
  const attempt = { key: '6d1f0c9e-4a35-4a0e-9d52-1f7a3c5b8e21', n: 1 }
  await restoreChatFileVersion(target, CHAT_FILE, 0, attempt)
  type('as sent, and more')
  await autosave()
  expect(host.saved).toEqual(['from before', 'as sent, and more'])
  expect(host.others).toEqual([])
})

it.each([
  ['by itself', autosave, null],
  ['by hand', manually, 'Only an Admin'],
  ['over a newer version', overwriting, 'Only an Admin'],
  ['before a message', beforeMessage, null],
  ['before a restart', quit, 'Only an Admin']
])('writes no other file there for a Member %s', async (_, save, refusal) => {
  await open(PLAIN_FILE)
  detach = attachEditorAutosaveController(store)
  type('mine')
  await (refusal ? expect(save()).rejects.toThrow(refusal) : save())
  expect(host.others).toEqual([])
  expect(host.saved).toEqual([])
  expect(disk.fs.writeFile).not.toHaveBeenCalled()
  expect(file().isDirty).toBe(true)
  expect(store.getState().editorDrafts[file().id]).toBe('mine')

  // The same save goes through once they may change the agent, so nothing else held it back.
  sharedWith('admin')
  if (refusal) {
    await save()
    expect(host.others).toContain('files.write')
  }
})

it.each([
  ['by itself', autosave, null],
  ['by hand', manually, 'Only an Admin'],
  ['before a restart', quit, 'Only an Admin']
])(
  'writes nowhere else when the chat stops taking edits midway, saving %s',
  async (_, save, why) => {
    await open(CHAT_FILE)
    detach = attachEditorAutosaveController(store)
    type('mine')
    host.takesEdits = false
    await (why ? expect(save()).rejects.toThrow(why) : save())
    expect(host.saved).toEqual([])
    expect(host.others).toEqual([])
    expect(disk.fs.writeFile).not.toHaveBeenCalled()
    expect(file().isDirty).toBe(true)
    expect(fileMemberReason(store.getState(), file())).toContain('Only an Admin')
  }
)
