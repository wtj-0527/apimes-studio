// The phone's edits against the real host store, over a line, a disk and restarts that fail at any point.
import type * as FsPromises from 'node:fs/promises'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  createMobileChatFileEditing,
  type MobileChatFileDraft,
  type MobileChatFileEditing
} from '../../../../../mobile/src/files/chat-files/mobile-chat-file-editing'
import { ChatFileVersions } from './chat-file-versions'

const disk = vi.hoisted(() => ({ writes: Infinity, largest: Infinity }))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>()
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const file = await real.open(...args)
      const write = file.writeFile.bind(file)
      return Object.assign(file, {
        sync: async () => {},
        writeFile: async (content: Buffer) => {
          if (disk.writes <= 0 || content.length > disk.largest) {
            throw new Error('ENOSPC: no space left on device')
          }
          disk.writes -= 1
          await write(content)
        }
      })
    }
  }
})

type Line = 'ok' | 'never sent' | 'answer lost' | 'arrives late'
const PHONE = { by: 'device', deviceId: 'phone' } as const
const TEAMMATE = { by: 'device', deviceId: 'teammate' } as const
const UPLOAD = '0b8f7c1e-4a53-4f0b-9c67-2f6f0d4a9e11'

let root = ''
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  Object.assign(disk, { writes: Infinity, largest: Infinity })
  root = await mkdtemp(join(tmpdir(), 'chat-file-interleavings-'))
})
afterEach(async () => {
  vi.useRealTimers()
  await rm(root, { recursive: true, force: true })
})

async function chat(first: string) {
  const store = join(root, 'chat-attachments')
  const path = join(store, UPLOAD, 'notes.md')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, first)
  let host = new ChatFileVersions(store)
  await host.keepOriginal(path)
  const read = (): Promise<string | null> => readFile(path, 'utf8').catch(() => null)
  return {
    path,
    read,
    host: () => host,
    restartHost: () => {
      host = new ChatFileVersions(store)
    },
    /** A teammate who always sees the newest text. */
    write: async (text: string) => {
      const saved = await host.save({
        path,
        content: Buffer.from(text),
        by: TEAMMATE,
        base: { revision: (await host.list(path))[0]!.revision }
      })
      expect(saved.status).toBe('saved')
    },
    remove: () => rm(path, { force: true }),
    holds: async (text: string): Promise<boolean> => {
      const folder = join(host.rootDir, UPLOAD)
      const kept = await Promise.all(
        (await readdir(folder)).map((name) => readFile(join(folder, name), 'utf8'))
      )
      return kept.includes(text)
    }
  }
}
type Chat = Awaited<ReturnType<typeof chat>>

/** Opens the file as the page does; a restart keeps only the stored draft. */
async function phone(
  file: Chat,
  options: {
    line?: () => Line
    during?: () => void
    onWrite?: (write: { before: string; after: string; overwrite: boolean }) => void
  } = {}
) {
  const late: (() => Promise<unknown>)[] = []
  const sent: string[] = []
  let line: Line = 'ok'
  let run = 0
  let draft: MobileChatFileDraft | null = null
  const open = (hostText: string | null): MobileChatFileEditing => {
    run += 1
    const mine = run
    return createMobileChatFileEditing({
      hostText,
      draft: JSON.parse(JSON.stringify(draft)),
      connected: () => true,
      // An app that was closed writes nothing any more.
      keepDraft: (kept) => {
        draft = mine === run ? kept : draft
      },
      onSaved: () => {},
      save: async ({ content, base, ...rest }) => {
        sent.push(content)
        const fate = options.line?.() ?? line
        const request = async () => {
          const before = await file.read()
          const result = await file.host().save({
            path: file.path,
            content: Buffer.from(content),
            by: PHONE,
            ...(base ? { base: { signature: base } } : {}),
            ...rest
          })
          const after = await file.read()
          if (before !== null && after !== null && before !== after) {
            options.onWrite?.({ before, after, overwrite: rest.overwrite === true })
          }
          return result
        }
        options.during?.()
        if (fate === 'never sent' || fate === 'arrives late') {
          if (fate === 'arrives late') {
            late.push(request)
          }
          throw new Error('connection lost')
        }
        const result = await request()
        if (fate === 'answer lost') {
          throw new Error('connection lost')
        }
        return result
      }
    })
  }
  let editing = open(await file.read())
  return {
    sent,
    get editing() {
      return editing
    },
    get draft() {
      return draft
    },
    set line(next: Line) {
      line = next
    },
    arrive: async () => {
      for (const request of late.splice(0)) {
        await request().catch(() => {})
      }
    },
    restart: async () => {
      editing.dispose()
      const hostText = await file.read()
      editing = open(hostText)
    }
  }
}

it('keeps an edit that never arrived, though an older version held the same text', async () => {
  const file = await chat('b\n2\n3\n4\n5\n')
  await file.write('a\n2\n3\n4\n5\n')
  const mine = await phone(file)
  mine.line = 'never sent'
  mine.editing.edit('b\n2\n3\n4\n5\n')
  await mine.editing.flush()
  await file.write('a\n2\n3\n4\nX\n')
  await mine.restart()
  mine.line = 'ok'
  await mine.editing.flush()
  expect(await file.read()).toBe('b\n2\n3\n4\nX\n')
  expect(mine.editing.read()).toMatchObject({ text: 'b\n2\n3\n4\nX\n', unsaved: false })
  expect(mine.draft).toBeNull()
})

it('keeps an undone edit undone when its save landed unheard, over two restarts', async () => {
  const file = await chat('a\n2\n3\n4\n5\n')
  const mine = await phone(file)
  mine.line = 'answer lost'
  mine.editing.edit('b\n2\n3\n4\n5\n')
  await mine.editing.flush()
  mine.editing.edit('a\n2\n3\n4\n5\n')
  await file.write('b\n2\n3\n4\nX\n')
  mine.line = 'never sent'
  await mine.restart()
  await mine.editing.flush()
  await mine.restart()
  mine.line = 'ok'
  await mine.editing.flush()
  expect(await file.read()).toBe('a\n2\n3\n4\nX\n')
  expect(mine.draft).toBeNull()
})

it('sends the text made smaller after the disk filled up, not the large one again', async () => {
  const file = await chat('one\n')
  const mine = await phone(file)
  disk.largest = 4096
  mine.editing.edit('x'.repeat(10_000))
  await mine.editing.flush()
  expect(mine.editing.read().status).toEqual({ state: 'failed', reason: 'disk' })
  mine.editing.edit('small')
  await mine.editing.flush()
  await mine.editing.flush()
  expect(mine.sent.slice(1)).toEqual(['small'])
  expect(await file.read()).toBe('small')
  expect(mine.editing.read().unsaved).toBe(false)
})

it('shows the edits of a deleted file again, and puts it back only by hand and only while it is gone', async () => {
  const file = await chat('one\n')
  const mine = await phone(file)
  await file.remove()
  mine.editing.edit('mine\n')
  await mine.editing.flush()
  expect(mine.editing.read().status).toEqual({ state: 'deleted' })

  await mine.restart()
  expect(mine.editing.read()).toMatchObject({ text: 'mine\n', unsaved: true })
  await mine.editing.flush()
  await mine.editing.flush()
  expect(mine.editing.read()).toMatchObject({ text: 'mine\n', status: { state: 'deleted' } })
  expect(await file.read()).toBeNull()

  await writeFile(file.path, 'someone put it back\n')
  await mine.editing.restoreFile()
  expect(mine.editing.read()).toMatchObject({ text: 'mine\n', status: { state: 'conflict' } })
  expect(await file.read()).toBe('someone put it back\n')

  await file.remove()
  await mine.restart()
  await mine.editing.flush()
  await mine.editing.restoreFile()
  expect(await file.read()).toBe('mine\n')
  expect(mine.draft).toBeNull()

  // With nothing held, an unreadable file is just that.
  await file.remove()
  await mine.restart()
  await mine.editing.flush()
  expect(mine.editing.read().unsaved).toBe(false)
  expect(await file.read()).toBeNull()
})

it('refuses a save that arrives after a newer one of the same edits', async () => {
  const file = await chat('a\n')
  const mine = await phone(file)
  mine.line = 'arrives late'
  mine.editing.edit('b\n')
  await mine.editing.flush()
  mine.editing.edit('a\n')
  mine.line = 'ok'
  await mine.editing.flush()
  await mine.arrive()
  expect(await file.read()).toBe('a\n')
  expect(mine.editing.read()).toMatchObject({ text: 'a\n', unsaved: false })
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

// Line 0 is only ever the phone's, line 4 only the teammate's, and both write line 2.
const lineOf = (text: string, line: number): string => text.split('\n')[line]!
const withLine = (text: string, line: number, value: string): string =>
  text
    .split('\n')
    .map((old, at) => (at === line ? value : old))
    .join('\n')

async function play(seed: number, steps: number): Promise<void> {
  const { roll, pick } = dice(seed)
  const file = await chat('a\n-\nc\n-\nt0\n')
  const log: string[] = []
  const shown = new Set<string>()
  const show = (text: string): void => text.split('\n').forEach((line) => shown.add(line))
  let troubled = true
  let typing: (() => void) | null = null
  const dropped: string[] = []
  const mine = await phone(file, {
    line: () =>
      troubled ? pick(['ok', 'ok', 'never sent', 'answer lost', 'arrives late'] as const) : 'ok',
    during: () => {
      typing?.()
      typing = null
    },
    onWrite: ({ before, after, overwrite }) => {
      const lost = before
        .split('\n')
        .filter((line) => /^t\d/.test(line) && !shown.has(line) && !after.includes(line))
      dropped.push(...(overwrite ? [] : lost))
    }
  })
  let own = 'a'
  let tokens = 0
  const typed = [mine.editing.read().text]
  const edit = (): void => {
    const { text } = mine.editing.read()
    if (text === '') {
      return // Nothing could be read, so the page has nothing to write in.
    }
    const next = withLine(text, pick([0, 0, 2]), pick(['a', 'b', 'c', 'a much longer line']))
    own = lineOf(next, 0)
    typed.push(next)
    mine.editing.edit(next)
  }
  const teammate = async (): Promise<void> => {
    const text = await file.read()
    if (text !== null) {
      tokens += 1
      disk.writes = Infinity
      await file.write(withLine(text, pick([4, 4, 2]), `t${tokens}`))
    }
  }
  const choose = async (): Promise<void> => {
    const state = mine.editing.read().status?.state
    if (state === 'deleted') {
      await mine.editing.restoreFile()
    } else if (state === 'conflict' && roll(2) === 0) {
      await mine.editing.saveMine()
    } else if (state === 'conflict') {
      const took = await mine.editing.takeLatest(async () => (await file.read()) ?? '')
      if (took === 'taken') {
        own = lineOf(mine.editing.read().text, 0)
      }
    }
  }
  const look = async (): Promise<void> => {
    const text = await file.read()
    if (text !== null && !mine.editing.read().unsaved) {
      mine.editing.hostChanged(text)
    }
  }
  const moves: Record<string, () => Promise<void>> = {
    edit: async () => edit(),
    undo: async () => {
      const now = mine.editing.read().text
      if (now === '') {
        return
      }
      const text = withLine(now, 0, lineOf(pick(typed), 0))
      own = lineOf(text, 0)
      mine.editing.edit(text)
    },
    save: () => mine.editing.flush(),
    'type during a save': async () => {
      typing = edit
      await mine.editing.flush()
      typing = null
    },
    teammate,
    'late arrival': () => mine.arrive(),
    'disk full': async () => {
      disk.writes = roll(6)
    },
    'disk freed': async () => {
      disk.writes = Infinity
    },
    restart: () => mine.restart(),
    'host restart': async () => file.restartHost(),
    delete: async () => (roll(4) === 0 ? file.remove() : undefined),
    choose,
    look
  }
  const check = async (): Promise<void> => {
    const { text, unsaved, status } = mine.editing.read()
    expect(dropped, 'someone else’s edits the phone never showed').toEqual([])
    if (text !== '') {
      expect(lineOf(text, 0), 'the phone’s own line').toBe(own)
    }
    if (unsaved) {
      expect(mine.draft?.content, 'the draft').toBe(text)
    } else {
      expect(mine.draft).toBeNull()
      const now = await file.read()
      if (now !== null && text !== '') {
        expect(lineOf(now, 0), 'the phone’s own line in the chat').toBe(own)
      }
      if (status?.state === 'saved') {
        expect(await file.holds(text), 'the chat holds what is called saved').toBe(true)
      }
    }
    show(text)
  }
  try {
    show(mine.editing.read().text)
    for (let step = 0; step < steps; step += 1) {
      const move = pick([...Object.keys(moves), 'edit', 'undo', 'save', 'save', 'teammate'])
      log.push(move)
      await moves[move]!()
      await check()
    }
    log.push('all well again')
    troubled = false
    disk.writes = Infinity
    await mine.arrive()
    for (let round = 0; round < 6 && mine.editing.read().unsaved; round += 1) {
      await mine.editing.flush()
      await choose()
      await check()
    }
    await look()
    expect(mine.editing.read().unsaved).toBe(false)
    const text = await file.read()
    expect(text === null || lineOf(text, 0)).toBe(text === null || own)
  } catch (error) {
    throw new Error(`Seed ${seed}: ${log.join(', ')}`, { cause: error })
  } finally {
    mine.editing.dispose()
    Object.assign(disk, { writes: Infinity, largest: Infinity })
    await rm(root, { recursive: true, force: true })
  }
}

it('never loses an edit, calls one saved that isn’t, or drops someone else’s, in any order', async () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    await play(seed, 40)
  }
})
