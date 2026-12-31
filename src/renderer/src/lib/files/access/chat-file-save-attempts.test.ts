// Desktop tabs of one chat file against the real host store, over a line, answers and windows that go away
// at any point, with and without locks between windows.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChatFileSaveRequest } from '@/runtime/files/chat-files/chat-file-client'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { ChatFileSaveResult } from '#shared/chat-files/chat-file-edit'
import { getWrittenContentDiskSignature } from '#shared/file-write/disk-baseline-signature'
import { ChatFileVersions } from '../../../../../main/native-chat/agent-session-attachments/versions/chat-file-versions'

type Host = {
  save: (request: ChatFileSaveRequest) => Promise<ChatFileSaveResult>
  era: string | undefined
}
const host = vi.hoisted((): Host => ({
  save: () => Promise.reject(new Error('no chat yet')),
  era: undefined
}))
vi.mock('@/store/index', () => ({ useAppStore: { getState: () => ({ editorDrafts: {} }) } }))
vi.mock('@/store/slices/editor/buffers/editor-buffer-views', () => ({
  editorBufferIdOfView: (_: unknown, id: string) => id
}))
vi.mock('@/lib/files/access/chat-store-file', () => ({ chatFileTarget: () => ({ kind: 'local' }) }))
vi.mock('@/runtime/files/chat-files/chat-file-client', () => ({
  chatFileEraOf: () => host.era,
  saveChatFile: (_: unknown, request: ChatFileSaveRequest, beforeSend?: () => void) => {
    beforeSend?.()
    return host.save(request)
  }
}))

const ME = { by: 'host' } as const
const TEAMMATE = { by: 'device', deviceId: 'teammate' } as const
const UPLOAD = '0b8f7c1e-4a53-4f0b-9c67-2f6f0d4a9e11'
type Line = 'ok' | 'never sent' | 'answer lost' | 'arrives late'

type World = {
  /** The window whose turn it is. */
  acting: number
  line: Line
  wrong: string[]
  /** Told which window wrote over everything, at its person's word. */
  onAsked: (window: number) => void
}

let root = ''
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

/** One chat's file, and what every window of the app shares. */
async function chat(first: string, { locks }: { locks: boolean }) {
  root = await mkdtemp(join(tmpdir(), 'chat-file-desktop-'))
  const store = join(root, 'agent-session-attachments')
  const path = join(store, UPLOAD, 'notes.md')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, first)
  const versions = new ChatFileVersions(store)
  await versions.keepOriginal(path)
  const kept = new Map<string, string>()
  const held = new Map<string, number>()
  const world: World = { acting: 0, line: 'ok', wrong: [], onAsked: () => {} }
  vi.stubGlobal('localStorage', {
    get length() {
      return kept.size
    },
    key: (at: number) => [...kept.keys()][at] ?? null,
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key)
  })
  const request = async (name: string, _: object, take: (lock: object | null) => unknown) => {
    const free = !held.has(name)
    if (free) {
      held.set(name, world.acting)
    }
    return take(free ? { name } : null)
  }
  vi.stubGlobal('navigator', locks ? { locks: { request } } : {})
  const late: { from: number; run: () => Promise<unknown> }[] = []
  const read = (): Promise<string> => readFile(path, 'utf8')
  host.save = async ({ content, ...rest }) => {
    const { line, acting: window } = world
    const run = async (): Promise<ChatFileSaveResult> => {
      const before = await read()
      const result = await versions.save({ ...rest, content: Buffer.from(content), by: ME })
      const after = await read()
      if (rest.overwrite && after !== before) {
        world.onAsked(window)
      } else if (lineOf(before, 4) !== lineOf(after, 4)) {
        world.wrong.push(`the teammate’s ${lineOf(before, 4)} went`)
      }
      return result
    }
    if (line === 'arrives late') {
      late.push({ from: window, run })
    }
    if (line === 'never sent' || line === 'arrives late') {
      throw new Error('connection lost')
    }
    const result = await run()
    if (line === 'answer lost') {
      throw new Error('connection lost')
    }
    return result
  }
  return {
    path,
    read,
    world,
    look: async (): Promise<string> => {
      host.era = (await versions.listFor(path, ME)).era
      return read()
    },
    teammate: async (text: string) => {
      const base = { revision: (await versions.list(path))[0]!.revision }
      await versions.save({ path, content: Buffer.from(text), by: TEAMMATE, base })
    },
    arrive: async () => {
      for (const { run } of late.splice(0)) {
        await run()
      }
    },
    /** A closed window lets go of its locks; without locks, its connection is all that knew its saves. */
    close: (window: number) => {
      held.forEach((by, name) => by === window && held.delete(name))
      if (!locks) {
        late.splice(0, Infinity, ...late.filter(({ from }) => from !== window))
      }
    }
  }
}
type Chat = Awaited<ReturnType<typeof chat>>

/** A tab as the editor keeps it: its draft and base outlive the window, nothing else does. */
async function openTab(file: Chat, window: number) {
  const load = () => {
    vi.resetModules()
    return import('./chat-file-save-attempts')
  }
  let saves = await load()
  let draft: string | undefined
  let text = await file.look()
  let base = getWrittenContentDiskSignature(text)
  let waiting = false
  const tab = (): OpenFile => ({
    id: `tab-${window}`,
    filePath: file.path,
    relativePath: file.path,
    worktreeId: 'w',
    language: 'markdown',
    isDirty: draft !== undefined,
    mode: 'edit',
    lastKnownDiskSignature: base
  })
  const show = (next: string): void => {
    draft = undefined
    text = next
    base = getWrittenContentDiskSignature(next)
    waiting = false
  }
  const save = async (word: { overwrite?: true } = {}): Promise<void> => {
    if (draft === undefined) {
      return
    }
    file.world.acting = window
    const content = new TextEncoder().encode(draft)
    const request = { content, base: { signature: base }, ...word }
    const result = await saves.saveOpenChatFile(tab(), request).catch(() => null)
    if (result?.status === 'saved') {
      show(result.merged?.content ?? draft)
    } else if (result) {
      waiting = true
    }
  }
  return {
    read: () => ({ text: draft ?? text, unsaved: draft !== undefined, waiting }),
    type: (next: string): void => {
      file.world.acting = window
      saves.noteChatFileTyping(tab(), draft, next)
      draft = next === text && !saves.chatFileSaveUnanswered(tab()) ? undefined : next
    },
    save,
    useMine: () => save({ overwrite: true }),
    useLatest: async (): Promise<void> => {
      file.world.acting = window
      const content = new TextEncoder().encode(draft)
      const aside = await saves.saveOpenChatFile(tab(), { content, aside: true }).catch(() => null)
      if (aside?.status === 'saved') {
        saves.forgetOpenChatFileSaves(tab())
        show(await file.look())
      }
    },
    look: async (): Promise<void> => {
      const latest = await file.look()
      if (draft === undefined) {
        show(latest)
      }
    },
    restart: async (): Promise<void> => {
      file.close(window)
      saves = await load()
      waiting = false
      const latest = await file.look()
      if (draft === undefined) {
        show(latest)
      }
    }
  }
}

const lineOf = (text: string, line: number): string => text.split('\n')[line]!
const withLine = (text: string, line: number, value: string): string =>
  text
    .split('\n')
    .map((old, at) => (at === line ? value : old))
    .join('\n')

// Either way the undo went, and the tab said it was saved.
it.each([
  ['the very draft its save was undone in', 'a\n2\n3\n4\n5\n'],
  ['a draft typed on in since', 'a\n2\n3\n4\nmore\n']
])('compares after restarts that can’t go on from an unheard save, given %s', async (_, given) => {
  const undone = 'a\n2\n3\n4\n5\n'
  const file = await chat(undone, { locks: false })
  const mine = await openTab(file, 0)
  file.world.line = 'answer lost'
  mine.type('b\n2\n3\n4\n5\n')
  await mine.save()
  mine.type(undone)
  await mine.restart()
  if (given !== undone) {
    mine.type(given)
    await mine.restart()
  }
  file.world.line = 'ok'
  // Asked again by hand, or by another restart, the answer stays the same.
  await mine.save()
  expect(mine.read()).toEqual({ text: given, unsaved: true, waiting: true })
  await mine.save()
  await mine.restart()
  await mine.save()
  expect(mine.read()).toEqual({ text: given, unsaved: true, waiting: true })
  expect(await file.read()).toBe('b\n2\n3\n4\n5\n')
  await mine.useMine()
  expect(mine.read()).toMatchObject({ text: given, unsaved: false })
  expect(await file.read()).toBe(given)
})

/** Repeatable, so a failing seed stays failing. */
function dice(seed: number) {
  let state = seed
  const roll = (sides: number): number => {
    state = (state + 0x6d2b79f5) | 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)
    return Math.floor((((mixed ^ (mixed >>> 14)) >>> 0) / 2 ** 32) * sides)
  }
  return { roll, pick: <T>(from: readonly T[]): T => from[roll(from.length)]! }
}

async function play(seed: number, steps: number): Promise<void> {
  const { roll, pick } = dice(seed)
  const locks = roll(2) === 0
  const file = await chat('a\n-\nc\n-\nt0\n-\na\n', { locks })
  const { world } = file
  const log = [locks ? 'with locks' : 'without locks']
  // Line 0 is only ever the first window's, line 6 the second's and line 4 the teammate's; all write line 2.
  const people = [
    { line: 0, own: 'a', written: false, tab: await openTab(file, 0) },
    { line: 6, own: 'a', written: false, tab: await openTab(file, 1) }
  ]
  type Someone = (typeof people)[number]
  // The other's line then says what this one saw there, until the other looks again.
  world.onAsked = (window) => {
    people[1 - window]!.written = true
  }
  const reread = (who: Someone): void => {
    const { text, unsaved } = who.tab.read()
    if (!unsaved && who.written) {
      Object.assign(who, { own: lineOf(text, who.line), written: false })
    }
  }
  const choose = async (who: Someone): Promise<void> => {
    if (who.tab.read().waiting && roll(2) === 0) {
      await who.tab.useMine()
    } else if (who.tab.read().waiting) {
      await who.tab.useLatest()
      const { text, unsaved } = who.tab.read()
      who.own = unsaved ? who.own : lineOf(text, who.line)
    }
  }
  let tokens = 0
  const moves: Record<string, (who: Someone) => Promise<void>> = {
    type: async (who) => {
      const at = pick([who.line, who.line, 2])
      who.tab.type(withLine(who.tab.read().text, at, pick(['a', 'b', 'c'])))
      who.own = lineOf(who.tab.read().text, who.line)
    },
    undo: async (who) => {
      who.tab.type(withLine(who.tab.read().text, who.line, 'a'))
      who.own = 'a'
    },
    save: (who) => who.tab.save(),
    teammate: async () => {
      tokens += 1
      await file.teammate(withLine(await file.read(), pick([4, 4, 2]), `t${tokens}`))
    },
    'late arrival': () => file.arrive(),
    restart: async (who) => {
      await who.tab.restart()
      reread(who)
    },
    look: async (who) => {
      await who.tab.look()
      reread(who)
    },
    choose
  }
  const check = async (): Promise<void> => {
    expect(world.wrong).toEqual([])
    const now = await file.read()
    for (const { line, own, written, tab } of people.filter((who) => !who.written)) {
      expect({ written, own: lineOf(tab.read().text, line) }).toEqual({ written, own })
      if (!tab.read().unsaved) {
        expect(lineOf(now, line), 'the person’s own line in the chat').toBe(own)
      }
    }
  }
  try {
    for (let step = 0; step < steps; step += 1) {
      const move = pick([...Object.keys(moves), 'type', 'undo', 'restart', 'save', 'save'])
      const who = pick(people)
      world.line = pick(['ok', 'ok', 'never sent', 'answer lost', 'arrives late'] as const)
      log.push(`${who === people[0] ? 'first' : 'second'}: ${move} (${world.line})`)
      await moves[move]!(who)
      await check()
    }
    log.push('all well again')
    world.line = 'ok'
    await file.arrive()
    for (let round = 0; round < 6; round += 1) {
      for (const who of people) {
        await who.tab.save()
        await choose(who)
        await check()
      }
    }
    for (const { tab } of people) {
      await tab.look()
      expect(tab.read()).toEqual({ text: await file.read(), unsaved: false, waiting: false })
    }
  } catch (error) {
    throw new Error(`Seed ${seed}: ${log.join(', ')}`, { cause: error })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

it('never loses an edit or calls one saved that isn’t, with two windows in any order', async () => {
  for (let seed = 1; seed <= 80; seed += 1) {
    await play(seed, 40)
  }
})
