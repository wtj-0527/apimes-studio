import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createElement } from 'react'
import { act, create } from 'react-test-renderer'
import { afterAll, beforeEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../../../src/shared/native-chat/native-chat-types'
import type { ChatFileSource } from '../../mobile-web-shell/bridge/native-capabilities/bridge-file-share-verb'
import { chatPaneKey } from '../../../../src/shared/agent-session/view/chat-pane-address'
import { botGroupRoomPaneKey } from '../../../../src/shared/bots/chats/bot-notification-pane-keys'

type Phone = {
  cache: string
  tapped: string | null
  scheduled: (string | null)[]
  onResume: () => void
  onTap: () => void
  arrival: { value: string }
}
const phone = vi.hoisted((): Phone => ({
  cache: '',
  tapped: null,
  scheduled: [],
  onResume: () => {},
  onTap: () => {},
  arrival: { value: '' }
}))
vi.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 35 },
  AppState: {
    currentState: 'active',
    addEventListener: (_: string, cb: (state: string) => void) => {
      phone.onResume = () => cb('active')
      return { remove() {} }
    }
  },
  DeviceEventEmitter: {
    addListener: (_: string, cb: () => void) => {
      phone.onTap = cb
      return { remove() {} }
    }
  }
}))
vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    enabled: () => true,
    schedule: (...args: (string | null)[]) => phone.scheduled.push(args[5] ?? null) > 0,
    opened: (take: boolean) => {
      const source = phone.tapped
      phone.tapped = take ? null : source
      return source
    }
  })
}))
vi.mock('expo-file-system', () => {
  class Entry {
    readonly uri: string
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = path.join(...parts.map((part) => (typeof part === 'string' ? part : part.uri)))
    }
    get name() {
      return path.basename(this.uri)
    }
    get exists() {
      return fs.existsSync(this.uri)
    }
    delete() {
      fs.rmSync(this.uri, { recursive: true })
    }
  }
  class File extends Entry {
    get modificationTime() {
      return this.exists ? fs.statSync(this.uri).mtimeMs : null
    }
    textSync() {
      return fs.readFileSync(this.uri, 'utf8')
    }
    writeSync(text: string) {
      fs.writeFileSync(this.uri, text)
    }
  }
  class Directory extends Entry {
    create() {
      fs.mkdirSync(this.uri, { recursive: true })
    }
    list() {
      return fs.readdirSync(this.uri).map((name) => new Directory(this.uri, name))
    }
  }
  return {
    Directory,
    File,
    FileMode: {},
    Paths: {
      get cache() {
        return phone.cache
      }
    }
  }
})
vi.mock('../host-file-handoff/native-host-file-handoff', () => ({
  hostFileRequestPath: (request: { attachmentPath: string }) => request.attachmentPath
}))
vi.mock('../../files/media/mobile-file-media-download', () => ({}))
vi.mock('../../i18n/mobile-i18n', () => ({ translate: (_: string, s: string) => s }))
vi.mock('../../i18n/use-mobile-translation', () => {
  const t = (_: string, s: string) => s
  return { useMobileTranslation: () => t }
})
vi.mock('../../host-catalog/host-store', () => ({
  loadHostCatalog: async () => [{ id: 'pc', credentialStatus: 'ready' }]
}))
vi.mock('../../session/use-session-route-request', () => ({
  useSessionRouteRequest: () => phone.arrival
}))

const SESSION = '0b6a1a52-3c0e-4f5d-9a77-1f2e3d4c5b6a'
const FILE = '/home/me/agent-session-attachments/7f9c2d1e-5a4b-4c3d-8e2f-a1b2c3d4e5f6/report.pdf'
const SOURCE = { paneKey: chatPaneKey(SESSION), worktreeId: 'repo::/work', itemId: 'item-9' }

beforeEach(() => {
  phone.cache = fs.mkdtempSync(path.join(os.tmpdir(), 'download-source-'))
  caches.push(phone.cache)
  phone.tapped = null
  phone.scheduled.length = 0
})
const caches: string[] = []
afterAll(() => {
  caches.forEach((cache) => fs.rmSync(cache, { recursive: true }))
})

async function renderHook(hook: () => void) {
  const Probe = () => {
    hook()
    return null
  }
  await act(async () => void create(createElement(Probe)))
}

/** The source the notification gets once the app has restarted and read its downloads back. */
async function sourceAfterRestart(source?: ChatFileSource) {
  const { downloadRecord, persist, restore } = await import('./download-file')
  const { schedule } = await import('./android-jobs')
  persist(downloadRecord('pc', 'peer', { attachmentPath: FILE, source }))
  const [record] = restore()
  expect(record?.hostId).toBe('pc')
  schedule(record!)
  return phone.scheduled[0]
}

it('a tap that starts the app opens the chat at the message a restored download came from', async () => {
  const { useDownloadTaps } = await import('../../notifications/navigation/use-download-taps')
  const { parseMobileSessionItemTarget } = await import('../../session/mobile-session-item-target')
  phone.tapped = (await sourceAfterRestart(SOURCE)) ?? null
  const open = vi.fn()
  await renderHook(() => useDownloadTaps(open))
  expect(open).toHaveBeenCalledTimes(1)
  const { hostId, sessionTarget } = open.mock.calls[0]![0]
  expect(hostId).toBe('pc')
  expect(sessionTarget.params).toMatchObject({ worktreeId: 'repo::/work', paneKey: SOURCE.paneKey })
  expect(parseMobileSessionItemTarget(sessionTarget.params.botItem)).toEqual({
    sessionId: SESSION,
    itemId: 'item-9',
    quiet: true
  })

  // Each tap is followed once, and a later one while the app runs as well.
  await act(async () => phone.onTap())
  expect(open).toHaveBeenCalledTimes(1)
  phone.tapped = JSON.stringify({ ...SOURCE, hostId: 'pc' })
  await act(async () => phone.onTap())
  expect(open).toHaveBeenCalledTimes(2)
  expect(open.mock.calls[1]![0].sessionTarget.params.paneIntent).not.toBe(
    sessionTarget.params.paneIntent
  )
})

it('restores a download saved before sources were, whose tap only opens the app', async () => {
  expect(await sourceAfterRestart()).toBeNull()
})

it('opens a room on its thread and a shared chat on itself', async () => {
  const { getNotificationNavigationTarget } =
    await import('../../notifications/navigation/notification-routing')
  const room = getNotificationNavigationTarget({
    hostId: 'pc',
    paneKey: botGroupRoomPaneKey('group-1'),
    threadId: 'thread-2'
  })
  expect(room?.sessionTarget?.params).toMatchObject({ groupId: 'group-1', threadId: 'thread-2' })
  const shared = getNotificationNavigationTarget({
    hostId: 'pc',
    paneKey: SOURCE.paneKey,
    itemId: 'item-9',
    executionHost: 'runtime:shared-bot-share1'
  })
  expect(shared?.sessionTarget?.params).toMatchObject({ sessionId: SESSION })
  expect(JSON.parse(shared!.sessionTarget!.params.botItem!)).toMatchObject({
    sessionId: SESSION,
    itemId: 'item-9'
  })
})

it('finds the message a file is in, and no source for a file no open chat shows', async () => {
  const { chatFileSource, useChatFileSource } =
    await import('../../files/attachments/chat-file-source')
  const message = (id: string, text: string): NativeChatMessage => ({
    id,
    role: 'assistant',
    blocks: [{ type: 'text', text }],
    timestamp: null,
    source: 'transcript'
  })
  const place = { paneKey: SOURCE.paneKey }
  // A Windows path reads back escaped.
  const rows = [
    message('a', 'hello'),
    message('b', FILE.replaceAll('/', '\\')),
    message('c', 'done')
  ]
  await renderHook(() => useChatFileSource(place, rows))
  expect(chatFileSource(FILE)).toEqual({ ...place, itemId: 'b' })
  expect(chatFileSource(FILE.replace('7f9c', '8f9c'))).toBeUndefined()
})

it('stays in the chat without an error when the message of a download is gone', async () => {
  const { useMobileSessionItemLink } = await import('../../session/use-mobile-session-item-link')
  const { mobileSessionFileTarget } = await import('../../session/mobile-session-item-target')
  const showToast = vi.fn()
  const missing = async (value: string) => {
    phone.arrival = { value }
    let link: ReturnType<typeof useMobileSessionItemLink> | undefined
    await renderHook(() => {
      link = useMobileSessionItemLink(showToast)
    })
    await act(async () => link!.navigation!.complete('missing'))
    expect(link!.navigation).toBeNull()
  }
  await missing(mobileSessionFileTarget(SESSION, 'item-9'))
  expect(showToast).not.toHaveBeenCalled()
  await missing(JSON.stringify({ sessionId: SESSION, itemId: 'item-9' }))
  expect(showToast).toHaveBeenCalledTimes(1)
})

it('keeps a cold tap through an effect restart and ignores corrupt source data', async () => {
  const { StrictMode } = await import('react')
  const { useDownloadTaps } = await import('../../notifications/navigation/use-download-taps')
  const open = vi.fn()
  phone.tapped = JSON.stringify({ ...SOURCE, hostId: 'pc' })
  function Probe() {
    useDownloadTaps(open)
    return null
  }
  await act(async () => void create(createElement(StrictMode, null, createElement(Probe))))
  expect(open).toHaveBeenCalledTimes(1)
  for (const source of ['null', '{', JSON.stringify({ ...SOURCE, hostId: 'gone' })]) {
    phone.tapped = source
    await act(async () => phone.onTap())
  }
  expect(open).toHaveBeenCalledTimes(1)
  expect(phone.tapped).toBeNull()
  const { downloadTapDiagnostic } = await import('../../diagnostics/download-tap')
  expect(downloadTapDiagnostic()).toMatch(/^Download tap \d+ unknown-host$/)
  phone.tapped = JSON.stringify({ ...SOURCE, hostId: 'pc' })
  await act(async () => phone.onResume())
  expect(open).toHaveBeenCalledTimes(2)
  expect(downloadTapDiagnostic()).toMatch(/^Download tap \d+ message$/)
})
