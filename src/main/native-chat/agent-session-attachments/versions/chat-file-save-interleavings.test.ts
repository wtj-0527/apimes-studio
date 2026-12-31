// Two editors of one chat file against the real host store, over a line, a disk and restarts that fail at
// any point.
import { randomUUID } from 'node:crypto'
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

type Disk = {
  writes: number
  largest: number
  /** False for a disk without hard links. */
  links: boolean
  /** Runs once, while a new text of the file in `folder` is written but isn't at its path yet. */
  placing: { folder: string; run: () => Promise<void> } | null
}
const disk = vi.hoisted((): Disk => ({
  writes: Infinity,
  largest: Infinity,
  links: true,
  placing: null
}))
vi.mock('node:fs/promises', async (importOriginal) => {
  const real = await importOriginal<typeof FsPromises>()
  return {
    ...real,
    link: async (...args: Parameters<typeof real.link>) => {
      if (!disk.links) {
        throw Object.assign(new Error('no hard links here'), { code: 'EPERM' })
      }
      return real.link(...args)
    },
    open: async (...args: Parameters<typeof real.open>) => {
      const file = await real.open(...args)
      const write = file.writeFile.bind(file)
      return Object.assign(file, {
        sync: async () => {
          const { placing } = disk
          if (placing && String(args[0]).startsWith(placing.folder)) {
            disk.placing = null
            await placing.run()
          }
        },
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

const resetDisk = (): void => {
  Object.assign(disk, { writes: Infinity, largest: Infinity, links: true, placing: null })
}

let root = ''
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  resetDisk()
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
    /** Other windows of the same person, each with a key of its own, enough to push out older ones. */
    crowd: async () => {
      disk.writes = Infinity
      const text = await read()
      for (let other = 0; text !== null && other < 50; other += 1) {
        const { era } = await host.listFor(path, PHONE)
        const attempt = { key: randomUUID(), n: 1, era }
        await host.save({ path, content: Buffer.from(text), by: PHONE, attempt })
      }
    },
    damageList: () => writeFile(join(host.rootDir, UPLOAD, 'manifest.json'), '{"half'),
    /** Whoever puts a file there just before the host's own reaches its path. */
    onPlacing: (run: () => Promise<void>) => {
      disk.placing = { folder: dirname(path), run }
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
    onWrite?: (write: { before: string | null; after: string; asked: boolean }) => void
    /** Told of anything the chat's computer answered that isn't so. */
    onLie?: (lie: string) => void
  } = {}
) {
  const late: (() => Promise<unknown>)[] = []
  const sent: string[] = []
  let line: Line = 'ok'
  let run = 0
  let draft: MobileChatFileDraft | null = null
  let device: string = PHONE.deviceId
  /** What the chat held as each version when it said so. */
  const confirmed = new Map<number, string>()
  const open = async (): Promise<MobileChatFileEditing> => {
    const hostText = await file.read()
    const listed = await file
      .host()
      .listFor(file.path, { by: 'device', deviceId: device })
      .catch(() => null)
    run += 1
    const mine = run
    return createMobileChatFileEditing({
      hostText,
      draft: JSON.parse(JSON.stringify(draft)),
      era: () => listed?.era,
      connected: () => true,
      // An app that was closed writes nothing any more.
      keepDraft: (kept) => {
        draft = mine === run ? kept : draft
      },
      onSaved: () => {},
      save: async ({ content, base, ...rest }) => {
        sent.push(content)
        const fate = options.line?.() ?? line
        const by = { by: 'device', deviceId: device } as const
        const request = async () => {
          const before = await file.read()
          const result = await file.host().save({
            path: file.path,
            content: Buffer.from(content),
            by,
            ...(base ? { base: { signature: base } } : {}),
            ...rest
          })
          const after = await file.read()
          if (result.status === 'saved') {
            const said = result.merged?.content ?? content
            const kept = (await file.host().read(file.path, result.revision)).toString()
            confirmed.set(result.revision, kept)
            if (kept !== said || (!rest.aside && after !== said)) {
              options.onLie?.(
                `saved ${said} as ${result.revision}, which is ${kept}, over ${after ?? 'nothing'}`
              )
            }
          }
          if (after !== null && before !== after) {
            const asked = rest.overwrite === true || rest.revive === true
            options.onWrite?.({ before, after, asked })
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
  let editing = await open()
  return {
    sent,
    get editing() {
      return editing
    },
    get draft() {
      return draft
    },
    /** What the version the editor calls saved held. */
    confirmed: () => confirmed.get(editing.savedRevision()),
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
      editing = await open()
    },
    /** The same draft on a phone the computer knows as another; the old one's connection is gone. */
    moveTo: async (next: string) => {
      device = next
      late.length = 0
      editing.dispose()
      editing = await open()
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

it('compares when a draft comes back on another device after a save it never heard of', async () => {
  const file = await chat('a\n')
  const mine = await phone(file)
  mine.line = 'answer lost'
  mine.editing.edit('b\n')
  await mine.editing.flush()
  mine.editing.edit('a\n')
  mine.line = 'ok'
  await mine.moveTo('new phone')
  await mine.editing.flush()
  expect(mine.editing.read()).toMatchObject({
    text: 'a\n',
    unsaved: true,
    status: { state: 'conflict' }
  })
  expect(mine.draft?.content).toBe('a\n')
  expect(await file.read()).toBe('b\n')
  await mine.editing.saveMine()
  expect(await file.read()).toBe('a\n')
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

it.each(['many other editors came since', 'the list of versions was rebuilt'])(
  'refuses a save that arrives once its number may be forgotten, and saves on: %s',
  async (why) => {
    const file = await chat('a\n')
    const mine = await phone(file)
    mine.line = 'arrives late'
    mine.editing.edit('b\n')
    await mine.editing.flush()
    mine.editing.edit('a\n')
    mine.line = 'ok'
    await mine.editing.flush()
    expect(mine.editing.read()).toMatchObject({ text: 'a\n', unsaved: false })
    await (why.startsWith('many') ? file.crowd() : file.damageList())
    await mine.arrive()
    expect(await file.read()).toBe('a\n')

    mine.editing.edit('c\n')
    await mine.editing.flush()
    expect(await file.read()).toBe('c\n')
    expect(mine.editing.read()).toMatchObject({ unsaved: false, status: { state: 'saved' } })
  }
)

it.each([
  ['with hard links', true],
  ['without hard links', false]
])(
  'compares with a deleted file that turns up while it is being put back, on a disk %s',
  async (_disk, links) => {
    const file = await chat('one\n')
    const mine = await phone(file)
    await file.remove()
    mine.editing.edit('mine\n')
    await mine.editing.flush()
    disk.links = links
    // The very text it held before it was deleted, so only its being there tells.
    for (const there of ['one\n', 'other\n']) {
      file.onPlacing(() => writeFile(file.path, there))
      await mine.editing.restoreFile()
      expect(await file.read()).toBe(there)
      expect(mine.editing.read()).toMatchObject({ text: 'mine\n', status: { state: 'conflict' } })
      expect(await readdir(dirname(file.path))).toEqual(['notes.md'])
      await file.remove()
    }
    file.onPlacing(() => writeFile(file.path, 'one\n'))
    const revision = 0
    const restored = await file.host().restore({ path: file.path, revision, by: TEAMMATE })
    expect(restored).toMatchObject({ status: 'saved', unchanged: true })
    await file.remove()
    disk.links = true
    await mine.editing.restoreFile()
    await mine.editing.restoreFile()
    expect(await file.read()).toBe('mine\n')
    expect(mine.draft).toBeNull()
  }
)

it('leaves a deleted file deleted, and every text kept, on a disk that can’t put it back at once', async () => {
  const file = await chat('one\n')
  const mine = await phone(file)
  disk.links = false
  await file.remove()
  mine.editing.edit('mine\n')
  await mine.editing.flush()
  await mine.editing.restoreFile()
  const refused = { text: 'mine\n', status: { state: 'deleted', unrestorable: true } }
  expect(mine.editing.read()).toMatchObject(refused)
  await mine.editing.flush()
  expect(mine.editing.read()).toMatchObject(refused)
  const restored = file.host().restore({ path: file.path, revision: 0, by: TEAMMATE })
  await expect(restored).rejects.toThrow('can’t put a deleted file back safely')

  file.restartHost()
  expect(await file.host().list(file.path)).toContainEqual(expect.objectContaining({ revision: 0 }))
  expect(await readdir(dirname(file.path))).toEqual([])
  expect(await file.holds('one\n')).toBe(true)
  expect(await file.holds('mine\n')).toBe(true)
  expect(mine.draft?.content).toBe('mine\n')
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

// Line 0 is only ever the phone's, line 6 the other window's and line 4 the teammate's; all write line 2.
const lineOf = (text: string, line: number): string => text.split('\n')[line]!
const withLine = (text: string, line: number, value: string): string =>
  text
    .split('\n')
    .map((old, at) => (at === line ? value : old))
    .join('\n')

type Dice = ReturnType<typeof dice>
type World = { file: Chat; dice: Dice; wrong: string[]; troubled: boolean }

/** One window's editor with somebody at it, who knows what their own line should say. */
async function person(world: World, line: number, onAsked: (after: string) => void) {
  const { file, wrong } = world
  const { roll, pick } = world.dice
  const shown = new Set<string>()
  let typing: (() => void) | null = null
  // Somebody else was told to write over the whole file, so this line says what they had there.
  let written = false
  const page = await phone(file, {
    line: () =>
      world.troubled
        ? pick(['ok', 'ok', 'never sent', 'answer lost', 'arrives late'] as const)
        : 'ok',
    during: () => {
      typing?.()
      typing = null
    },
    onLie: (lie) => wrong.push(lie),
    onWrite: ({ before, after, asked }) => {
      const there = new Set(after.split('\n'))
      const lost = (before ?? '')
        .split('\n')
        .filter((text) => /^t\d+$/.test(text) && !shown.has(text) && !there.has(text))
      if (asked) {
        onAsked(after)
      } else if (lost.length > 0) {
        wrong.push(`dropped ${lost.join()}, which this page never showed`)
      }
    }
  })
  const read = () => page.editing.read()
  let own = lineOf(read().text, line)
  const typed = [read().text]
  const edit = (next: string): void => {
    own = lineOf(next, line)
    typed.push(next)
    page.editing.edit(next)
  }
  // Where nothing could be read, the page has nothing to write in.
  const change = (): void => {
    const { text } = read()
    if (text !== '') {
      edit(withLine(text, pick([line, line, 2]), pick(['a', 'b', 'c', 'a much longer line'])))
    }
  }
  const look = async (): Promise<void> => {
    const text = await file.read()
    if (text !== null && !read().unsaved) {
      page.editing.hostChanged(text)
      own = written && text !== '' ? lineOf(text, line) : own
      written = false
    }
  }
  const choose = async (): Promise<void> => {
    const state = read().status?.state
    if (state === 'deleted') {
      if (roll(3) === 0) {
        const there = pick(typed.filter((text) => text !== ''))
        file.onPlacing(async () => {
          await writeFile(file.path, there)
          reappeared = there
        })
      }
      let reappeared: string | null = null
      await page.editing.restoreFile()
      disk.placing = null
      const now = await file.read()
      if (reappeared !== null && now !== reappeared) {
        wrong.push(`wrote ${now ?? 'nothing'} over ${String(reappeared)}, which had just turned up`)
      }
    } else if (state === 'conflict' && roll(2) === 0) {
      await page.editing.saveMine()
    } else if (state === 'conflict') {
      const took = await page.editing.takeLatest(async () => (await file.read()) ?? '')
      if (took === 'taken') {
        own = lineOf(read().text, line)
      }
    }
  }
  const check = async (): Promise<void> => {
    const { text, unsaved, status } = read()
    expect(wrong).toEqual([])
    if (written && !unsaved && text !== '') {
      own = lineOf(text, line)
    }
    if (text !== '' && !written) {
      expect(lineOf(text, line), 'the person’s own line').toBe(own)
    }
    if (unsaved) {
      expect(page.draft?.content, 'the draft').toBe(text)
    } else {
      expect(page.draft).toBeNull()
      const now = await file.read()
      if (now !== null && text !== '' && !written) {
        expect(lineOf(now, line), 'the person’s own line in the chat').toBe(own)
      }
      if (status?.state === 'saved') {
        expect(page.confirmed(), 'what the chat holds as the version called saved').toBe(text)
      }
    }
    text.split('\n').forEach((each) => shown.add(each))
  }
  await check()
  return {
    page,
    choose,
    look,
    check,
    change,
    overwritten: () => {
      written = true
    },
    undo: () => {
      const { text } = read()
      if (text !== '') {
        edit(withLine(text, line, lineOf(pick(typed), line)))
      }
    },
    typeDuringSave: async () => {
      typing = change
      await page.editing.flush()
      typing = null
    }
  }
}

async function play(seed: number, steps: number): Promise<void> {
  const file = await chat('a\n-\nc\n-\nt0\n-\nw\n')
  const world: World = { file, dice: dice(seed), wrong: [], troubled: true }
  const { roll, pick } = world.dice
  const log: string[] = []
  let tokens = 0
  // Each is told when the other was asked to write over everything, or to put a deleted file back.
  const mine = await person(world, 0, () => other.overwritten())
  const other = await person(world, 6, () => mine.overwritten())
  const people = [mine, other]
  const teammate = async (): Promise<void> => {
    const text = await file.read()
    if (text !== null) {
      tokens += 1
      disk.writes = Infinity
      await file.write(withLine(text, pick([4, 4, 2]), `t${tokens}`))
    }
  }
  type Someone = typeof mine
  const moves: Record<string, (who: Someone) => Promise<void>> = {
    edit: async (who) => who.change(),
    undo: async (who) => who.undo(),
    save: (who) => who.page.editing.flush(),
    'type during a save': (who) => who.typeDuringSave(),
    teammate,
    'late arrival': (who) => who.page.arrive(),
    'disk full': async () => {
      disk.writes = roll(6)
    },
    'disk freed': async () => {
      disk.writes = Infinity
    },
    restart: (who) => who.page.restart(),
    'another device': (who) => who.page.moveTo(`phone ${roll(3)}`),
    'other disk': async () => {
      disk.links = roll(3) > 0
    },
    'host restart': async () => file.restartHost(),
    'many editors': async () => (roll(8) === 0 ? file.crowd() : undefined),
    'damaged list': async () => (roll(3) === 0 ? file.damageList() : undefined),
    delete: async () => (roll(4) === 0 ? file.remove() : undefined),
    choose: (who) => who.choose(),
    look: (who) => who.look()
  }
  const check = async (): Promise<void> => {
    for (const who of people) {
      await who.check()
    }
  }
  try {
    for (let step = 0; step < steps; step += 1) {
      const often = ['edit', 'undo', 'save', 'save', 'teammate', 'another device']
      const move = pick([...Object.keys(moves), ...often])
      const who = pick([mine, mine, other])
      log.push(`${who === mine ? 'phone' : 'window'}: ${move}`)
      await moves[move]!(who)
      await check()
    }
    log.push('all well again')
    world.troubled = false
    disk.writes = Infinity
    disk.links = true
    for (const who of people) {
      await who.page.arrive()
    }
    for (let round = 0; round < 8; round += 1) {
      for (const who of people.filter(({ page }) => page.editing.read().unsaved)) {
        await who.page.editing.flush()
        await who.choose()
        await check()
      }
    }
    for (const who of people) {
      await who.look()
      expect(who.page.editing.read().unsaved).toBe(false)
    }
    await check()
  } catch (error) {
    throw new Error(`Seed ${seed}: ${log.join(', ')}`, { cause: error })
  } finally {
    people.forEach(({ page }) => page.editing.dispose())
    resetDisk()
    await rm(root, { recursive: true, force: true })
  }
}

it('never loses an edit, calls one saved that isn’t, or drops someone else’s, in any order', async () => {
  for (let seed = 1; seed <= 100; seed += 1) {
    await play(seed, 40)
  }
})
