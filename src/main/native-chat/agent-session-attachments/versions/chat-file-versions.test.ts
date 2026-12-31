import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  unlink,
  writeFile
} from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type * as FsPromises from 'node:fs/promises'
import { getDiskBaselineSignature } from '#shared/file-write/disk-baseline-signature'
import { attachmentContentUploadId } from '../agent-session-attachment-content-id'

// The nth change to the disk fails, as a crash or a full disk there would.
const fault = vi.hoisted(() => ({ after: -1, copy: false, original: false }))
const reads = vi.hoisted((): string[] => [])
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof FsPromises>()
  const step = (): void => {
    if (fault.after === 0) {
      throw Object.assign(new Error('disk stopped'), { code: 'EIO' })
    }
    fault.after -= fault.after > 0 ? 1 : 0
  }
  return {
    ...fs,
    readFile: async (...args: Parameters<typeof fs.readFile>) => {
      reads.push(String(args[0]))
      if (fault.original && /[\\/]0-[0-9a-f]{64}$/.test(String(args[0]))) {
        throw Object.assign(new Error('disk stopped'), { code: 'EIO' })
      }
      return fs.readFile(...args)
    },
    copyFile: async (...args: Parameters<typeof fs.copyFile>) => {
      if (fault.copy) {
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
      }
      return fs.copyFile(...args)
    },
    rename: async (...args: Parameters<typeof fs.rename>) => {
      step()
      return fs.rename(...args)
    },
    open: async (...args: Parameters<typeof fs.open>) => {
      if (args[1] === 'wx') {
        step()
      } else {
        reads.push(String(args[0]))
      }
      return fs.open(...args)
    }
  }
})
import { AgentSessionAttachmentStore } from '../agent-session-attachment-store'
import { readChatFileCover } from '../covers/chat-file-cover'
import type { ChatFileAttempt } from '#shared/chat-files/chat-file-attempt'
import { ChatFileVersions } from './chat-file-versions'

const UPLOAD = '11111111-1111-4111-8111-111111111111'
const ME = { by: 'host' as const }
const MINA = {
  by: 'device' as const,
  deviceId: 'd1',
  accountId: 'mina',
  account: 'Mina',
  own: false
}
const LIST = '# List\n- [ ] one\ntext\n- [ ] two\ntext\n- [ ] three\n'

const roots: string[] = []
afterEach(async () => {
  fault.after = -1
  fault.copy = false
  fault.original = false
  vi.useRealTimers()
  for (const root of roots.splice(0)) {
    await rm(root, { recursive: true, force: true })
  }
})

async function chatFile(content = LIST, name = '发布 清单.md') {
  const parent = await mkdtemp(join(tmpdir(), 'chat-file-versions-'))
  roots.push(parent)
  const root = join(parent, 'agent-session-attachments')
  const path = join(root, UPLOAD, name)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
  const open = () => new ChatFileVersions(root)
  const versions = open()
  await versions.keepOriginal(path)
  const save = (
    from: string,
    to: string,
    by: typeof ME | typeof MINA = ME,
    store: ChatFileVersions = versions
  ) =>
    store.save({
      path,
      base: { signature: getDiskBaselineSignature(from) },
      content: Buffer.from(to),
      by
    })
  const text = () => readFile(path, 'utf8')
  const kept = async (store: ChatFileVersions = versions) => {
    const all = await store.list(path)
    return Promise.all(
      all.map(async ({ revision }) => (await store.read(path, revision)).toString())
    )
  }
  return { parent, root, path, versions, open, save, text, kept }
}

it('keeps the file as it was sent through every edit, and restores it byte for byte', async () => {
  const sent = Buffer.from([0xef, 0xbb, 0xbf, ...Buffer.from('a\r\nb'), 0])
  const { path, versions } = await chatFile()
  await versions.forget(UPLOAD)
  await writeFile(path, sent)
  await versions.keepOriginal(path)
  let revision = 0
  vi.useFakeTimers({ toFake: ['Date'] })
  for (let edit = 1; edit <= 15; edit += 1) {
    vi.setSystemTime(edit * 60 * 60 * 1000)
    const saved = await versions.save({
      path,
      base: { revision },
      content: Buffer.from(`edit ${edit}`),
      by: ME
    })
    expect(saved.status).toBe('saved')
    revision = saved.status === 'saved' ? saved.revision : -1
  }
  const listed = await versions.list(path)
  // The newest, ten before it, and the original.
  expect(listed).toHaveLength(12)
  expect(listed.at(-1)).toMatchObject({ revision: 0, original: true, by: { by: 'sent' } })
  await versions.restore({ path, revision: 0, base: { revision }, by: ME })
  expect((await readFile(path)).equals(sent)).toBe(true)
  expect((await versions.read(path, revision)).toString()).toBe('edit 15')
})

it('lets one of two saves from the same version through, and loses neither text', async () => {
  const { save, text, kept, versions, path } = await chatFile('one\n')
  const both = await Promise.all([save('one\n', 'mine\n'), save('one\n', 'theirs\n', MINA)])
  expect(both.map(({ status }) => status)).toEqual(['saved', 'conflict'])
  expect(await text()).toBe('mine\n')
  // "Use latest" keeps the losing text as a version; "use mine" keeps the one it replaces.
  await versions.save({ path, content: Buffer.from('theirs\n'), by: MINA, aside: true })
  expect(await text()).toBe('mine\n')
  await versions.save({ path, content: Buffer.from('third\n'), by: MINA, overwrite: true })
  expect(await text()).toBe('third\n')
  expect((await kept()).toSorted()).toEqual(['mine\n', 'one\n', 'theirs\n', 'third\n'])
})

it('merges edits to separate lines and refuses edits to the same or touching lines', async () => {
  const { save, text } = await chatFile()
  const mine = LIST.replace('[ ] one', '[x] one')
  const theirs = LIST.replace('[ ] three', '[x] three')
  await save(LIST, mine)
  expect(await save(LIST, theirs, MINA)).toMatchObject({
    status: 'saved',
    merged: { by: ME, content: mine.replace('[ ] three', '[x] three') }
  })
  expect(await text()).toBe(mine.replace('[ ] three', '[x] three'))
  // Typed on the same line while that save ran, from text the merge never reached.
  const typedOn = theirs.replace('[x] three', '[x] three, today')
  expect(await save(theirs, typedOn, MINA)).toMatchObject({ status: 'saved' })
  expect(await text()).toBe(mine.replace('[ ] three', '[x] three, today'))
  expect((await save(LIST, LIST.replace('# List', '# Other'), MINA)).status).toBe('conflict')
})

it('answers a save whose reply was lost as saved, not as a conflict', async () => {
  const { save, versions, path } = await chatFile('one\n')
  await save('one\n', 'two\n')
  expect(await save('one\n', 'two\n')).toMatchObject({ status: 'saved', unchanged: true })
  expect(await versions.list(path)).toHaveLength(2)
})

it('takes a merged save sent again as the same save, not as one more version', async () => {
  const { save, versions, path } = await chatFile(LIST)
  await save(LIST, LIST.replace('[ ] one', '[x] one'))
  const mine = LIST.replace('[ ] three', '[x] three')
  const first = await save(LIST, mine, MINA)
  const kept = await versions.list(path)
  expect(await save(LIST, mine, MINA)).toMatchObject({
    status: 'saved',
    unchanged: true,
    merged: { content: LIST.replaceAll('[ ] one', '[x] one').replace('[ ] three', '[x] three') }
  })
  expect(first.status).toBe('saved')
  expect(await versions.list(path)).toEqual(kept)
})

it('reads whole after a stop at any step of a save, keeping both texts', async () => {
  for (let step = 0; step < 12; step += 1) {
    const { save, text, kept, open, versions } = await chatFile('one\n')
    await save('one\n', 'two\n')
    fault.after = step
    const failed = await save('two\n', 'three\n').then(
      () => false,
      () => true
    )
    fault.after = -1
    expect(['two\n', 'three\n']).toContain(await text())
    const reopened = open()
    const now = await text()
    expect(await save(now, 'three\n', ME, reopened)).toMatchObject({ status: 'saved' })
    expect(await text()).toBe('three\n')
    expect(await kept(reopened)).toContain('one\n')
    if (!failed) {
      expect(step).toBeGreaterThan(3)
      return
    }
    expect(versions).toBeDefined()
  }
  throw new Error('No save finished')
})

it('keeps what another program wrote over the file before replacing it', async () => {
  const { path, save, kept, text } = await chatFile('one\n')
  await save('one\n', 'two\n')
  await writeFile(path, 'by a program\n')
  expect((await save('two\n', 'three\n')).status).toBe('conflict')
  expect(await text()).toBe('by a program\n')
  expect(await kept()).toEqual(['by a program\n', 'two\n', 'one\n'])
  expect((await save('by a program\n', 'four\n')).status).toBe('saved')
  expect(await kept()).toContain('by a program\n')
})

it('never writes again a file that was deleted, unless asked to restore it', async () => {
  const { path, save, versions, text } = await chatFile('one\n')
  await save('one\n', 'two\n')
  await unlink(path)
  expect((await save('two\n', 'three\n')).status).toBe('missing')
  await expect(text()).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await versions.restore({ path, revision: 1, by: ME })).toMatchObject({ status: 'saved' })
  expect(await text()).toBe('two\n')
})

it('refuses paths outside the store, links out of it and pictures stored by their content', async () => {
  const { parent, root, path, versions } = await chatFile()
  const outside = join(parent, 'secret.md')
  await writeFile(outside, 'secret')
  const link = join(root, UPLOAD, 'link.md')
  await symlink(outside, link)
  const bytes = Buffer.from('<p>snapshot</p>')
  const shared = join(root, attachmentContentUploadId(bytes), 'app.html')
  await mkdir(dirname(shared), { recursive: true })
  await writeFile(shared, bytes)
  const refused = [
    outside,
    link,
    shared,
    join(root, UPLOAD, '.upload.part'),
    `${root}/${UPLOAD}/../${UPLOAD}/list.md`,
    `${path}/more`,
    'C:\\agent-session-attachments\\list.md'
  ]
  for (const target of refused) {
    await expect(
      versions.save({ path: target, content: Buffer.from('x'), by: ME, overwrite: true })
    ).rejects.toThrow(/can’t be (edited|changed)/)
  }
  expect(await readFile(outside, 'utf8')).toBe('secret')
  expect((await readFile(shared)).equals(bytes)).toBe(true)
})

it('reads no other chat’s file through a link in a chat’s own folder', async () => {
  const root = join(await mkdtemp(join(tmpdir(), 'chat-file-link-')), 'agent-session-attachments')
  roots.push(dirname(root))
  const picture = join(root, '33333333-3333-4333-8333-333333333333', 'c.png')
  const linked = join(root, UPLOAD, 'link.png')
  await Promise.all([picture, linked].map((path) => mkdir(dirname(path), { recursive: true })))
  await writeFile(picture, 'old')
  await symlink(picture, linked)
  const store = new AgentSessionAttachmentStore(root, { hasSession: () => true })
  const thumbnail = async () => ({
    bytes: new Uint8Array(1),
    mimeType: 'image/png' as const,
    width: 1,
    height: 1
  })
  const reads = (path: string) => [
    () => store.readPreview(path),
    () => store.readTextChunk({ path, offset: 0, length: 3 }),
    () => readChatFileCover(root, path, 64, thumbnail)
  ]
  for (const read of reads(picture)) {
    await expect(read()).resolves.toBeDefined()
  }
  for (const read of reads(linked)) {
    await expect(read()).rejects.toThrow()
  }
  expect(await store.versions.keepOriginal(linked)).toBe(false)
})

it('counts a person’s attempts apart from another’s that go by the same key', async () => {
  const { path, versions, text } = await chatFile('one\n')
  const key = randomUUID()
  const send = async (by: typeof ME | typeof MINA, n: number, to: string, since?: number) =>
    versions.save({
      path,
      content: Buffer.from(to),
      by,
      base: { revision: 0 },
      attempt: { key, n, since, era: (await versions.listFor(path, by)).era }
    })
  expect(await send(MINA, 1000, 'hers\n')).toMatchObject({ status: 'saved' })
  // Neither refused as older than hers, nor taken to go on from hers.
  expect(await send(ME, 2, 'mine\n', 1)).toMatchObject({ status: 'conflict' })
  expect(await text()).toBe('hers\n')
})

it('rebuilds a damaged list of versions from the kept files', async () => {
  const { parent, save, kept, open } = await chatFile('one\n')
  await save('one\n', 'two\n')
  const folder = join(parent, 'agent-session-attachment-versions', UPLOAD)
  await writeFile(join(folder, 'manifest.json'), '{"half')
  expect(await kept(open())).toEqual(['two\n', 'one\n'])
  expect((await readdir(folder)).some((name) => name.startsWith('manifest.json.damaged'))).toBe(
    true
  )
})

it.each(['many other editors came since', 'the list of versions was rebuilt'])(
  'writes nothing for a save from before it lost track of some, and leaves the next to the person: %s',
  async (why) => {
    const { parent, path, versions, text } = await chatFile('one\ntwo\n')
    const eraNow = async () => (await versions.listFor(path, ME)).era
    const opened = await eraNow()
    const send = (attempt: ChatFileAttempt, from: string, to: string) =>
      versions.save({
        path,
        content: Buffer.from(to),
        by: ME,
        base: { signature: getDiskBaselineSignature(from) },
        attempt: { era: opened, ...attempt }
      })
    const mine = randomUUID()
    // It landed, but its editor never heard so, and has undone it meanwhile.
    await send({ key: mine, n: 1 }, 'one\ntwo\n', 'mine\ntwo\n')
    if (why.startsWith('many')) {
      for (let other = 0; other < 50; other += 1) {
        await send({ key: randomUUID(), n: 1 }, 'mine\ntwo\n', 'mine\ntwo\n')
      }
    } else {
      const folder = join(parent, 'agent-session-attachment-versions', UPLOAD)
      await writeFile(join(folder, 'manifest.json'), '{"half')
    }
    const era = await eraNow()
    expect(era).not.toBe(opened)
    // Even over what it holds now, as the person said, or beside it.
    const late = { path, content: Buffer.from('late\n'), by: ME, attempt: { key: mine, n: 2 } }
    for (const request of [
      { overwrite: true },
      { aside: true },
      { attempt: { ...late.attempt, era: opened } }
    ]) {
      expect(await versions.save({ ...late, ...request })).toEqual({ status: 'resync', era })
    }
    expect(await versions.restore({ ...late, revision: 0 })).toEqual({ status: 'resync', era })
    expect(
      await send({ key: mine, n: 3, era, since: 0, lost: true }, 'one\ntwo\n', 'one\nmore\n')
    ).toMatchObject({ status: 'conflict' })
    expect(await text()).toBe('mine\ntwo\n')
    // One with nothing unanswered goes on as ever.
    expect(
      await send({ key: randomUUID(), n: 1, era }, 'mine\ntwo\n', 'mine\nnew\n')
    ).toMatchObject({ status: 'saved' })
  }
)

it.each([
  ['a document over 10 MB', 'long.md', 11 * 1024 * 1024],
  ['a picture', 'shot.png', 64],
  ['a recording', 'call.mp3', 64]
])('has %s as it was sent before anyone is given its path', async (_what, name, size) => {
  const { root } = await chatFile()
  const store = new AgentSessionAttachmentStore(root, { hasSession: () => true })
  const sent = Buffer.alloc(size, 'a')
  const path = await store.storeFile(name, sent)
  await writeFile(path, 'written over by an agent')
  expect((await store.versions.read(path, 0)).equals(sent)).toBe(true)

  const upload = { callerKey: 'me', name, byteLength: 3 }
  const { uploadId } = await store.stageUpload(upload)
  await store.appendBytes({ callerKey: 'me', uploadId }, 0, Buffer.from('abc'))
  const committed = await store.commitUpload({ callerKey: 'me', uploadId })
  await writeFile(committed.path, 'written over by an agent')
  expect((await store.versions.read(committed.path, 0)).toString()).toBe('abc')
})

it('still sends a file whose original can’t be kept, and never writes over it', async () => {
  const { root } = await chatFile()
  const store = new AgentSessionAttachmentStore(root, { hasSession: () => true })
  fault.copy = true
  const path = await store.storeFile('plan.md', Buffer.from('sent'))
  fault.copy = false
  expect(await readFile(path, 'utf8')).toBe('sent')
  expect(await store.versions.list(path)).toEqual([])
  const change = { path, content: Buffer.from('x'), by: ME }
  await expect(store.versions.save({ ...change, overwrite: true })).rejects.toThrow('safe copy')
  await expect(store.versions.save({ ...change, aside: true })).rejects.toThrow('safe copy')
  await expect(store.versions.restore({ path, revision: 0, by: ME })).rejects.toThrow('safe copy')
  expect(await readFile(path, 'utf8')).toBe('sent')
})

const breakOriginal = {
  gone: (original: string) => unlink(original),
  'of other bytes, as many as before': async (original: string) =>
    writeFile(original, 'x'.repeat((await readFile(original)).length))
}
const breakList = {
  'its list whole': async () => {},
  'its list damaged': (folder: string) => writeFile(join(folder, 'manifest.json'), '{"half'),
  'no list': (folder: string) => unlink(join(folder, 'manifest.json')),
  'a save that stopped midway': async (folder: string) => {
    const list = join(folder, 'manifest.json')
    const manifest = JSON.parse(await readFile(list, 'utf8'))
    await writeFile(list, JSON.stringify({ ...manifest, pending: manifest.versions[1] }))
  }
}
it.each(
  Object.entries(breakOriginal).flatMap(([original, spoil]) =>
    Object.entries(breakList).map(([list, spoilList]) => ({ original, spoil, list, spoilList }))
  )
)('changes nothing once the original is $original, with $list', async ({ spoil, spoilList }) => {
  const { path, parent, save, text, open } = await chatFile('sent\n')
  await save('sent\n', 'mine\n')
  await save('mine\n', 'theirs\n', MINA)
  const folder = join(parent, 'agent-session-attachment-versions', UPLOAD)
  const names = await readdir(folder)
  await spoil(
    join(
      folder,
      names.find((name) => name.startsWith('0-'))!
    )
  )
  await spoilList(folder)
  const held = async (): Promise<string[][]> =>
    Promise.all(
      (await readdir(folder))
        .toSorted()
        .map(async (name) => [name, await readFile(join(folder, name), 'utf8')])
    )
  const before = await held()

  const versions = open()
  const change = { path, content: Buffer.from('new\n'), by: ME }
  for (const refused of [
    () => versions.save({ ...change, base: { revision: 0 } }),
    () => versions.save({ ...change, base: { revision: 2 } }),
    () => versions.save({ ...change, overwrite: true }),
    () => versions.save({ ...change, aside: true }),
    () => versions.restore({ path, revision: 1, by: ME })
  ]) {
    await expect(refused()).rejects.toThrow('safe copy')
  }
  expect(await versions.list(path)).toEqual([])
  expect(await versions.keepOriginal(path)).toBe(false)
  await versions.tell(path, 'chat', 1)
  await versions.observe(path)
  expect(await text()).toBe('theirs\n')
  expect(await held()).toEqual(before)

  // Nor is a file that was deleted meanwhile put back from what is left.
  await unlink(path)
  await expect(versions.restore({ path, revision: 1, by: ME })).rejects.toThrow('safe copy')
  await expect(text()).rejects.toMatchObject({ code: 'ENOENT' })
  expect(await held()).toEqual(before)
})

it('says it can’t tell, not that there is no original, while the disk can’t be read', async () => {
  const { path, versions, save, text } = await chatFile('sent\n')
  fault.original = true
  await expect(versions.list(path)).rejects.toThrow('disk stopped')
  await expect(save('sent\n', 'mine\n')).rejects.toThrow('disk stopped')
  expect(await text()).toBe('sent\n')
  fault.original = false
  expect(await versions.list(path)).toHaveLength(1)
  expect((await save('sent\n', 'mine\n')).status).toBe('saved')
})

it('counts a version its agent knows among the ten earlier ones, and keeps it', async () => {
  const { path, versions, save } = await chatFile('sent\n')
  await save('sent\n', 'told\n')
  await versions.tell(path, 'chat', 1)
  await save('told\n', 'newest\n', MINA)
  for (let edit = 1; edit <= 14; edit += 1) {
    await versions.save({ path, content: Buffer.from(`aside ${edit}`), by: MINA, aside: true })
  }
  const listed = (await versions.list(path)).map(({ revision }) => revision)
  // The current one, ten earlier ones with the one its agent knows, and the original.
  expect(listed).toEqual([2, 16, 15, 14, 13, 12, 11, 10, 9, 8, 1, 0])
  await versions.tell(path, 'chat', 2)
  await versions.save({ path, content: Buffer.from('one more'), by: MINA, aside: true })
  expect((await versions.list(path)).map(({ revision }) => revision)).not.toContain(1)
})

it('keeps to its limits however texts are added, leaving no other text on the disk', async () => {
  const { path, parent, versions, open } = await chatFile('sent\n')
  const folder = join(parent, 'agent-session-attachment-versions', UPLOAD)
  const onDisk = async (): Promise<string[]> =>
    (await readdir(folder)).filter((name) => name !== 'manifest.json')
  for (let edit = 1; edit <= 14; edit += 1) {
    await versions.save({ path, content: Buffer.from(`aside ${edit}`), by: MINA, aside: true })
  }
  // The file, still as it was sent, and ten more.
  expect(await versions.list(path)).toHaveLength(11)
  expect(await onDisk()).toHaveLength(11)
  for (let edit = 1; edit <= 14; edit += 1) {
    await writeFile(path, `by a program ${edit}`)
    await versions.observe(path)
  }
  expect(await versions.list(path)).toHaveLength(12)
  expect(await onDisk()).toHaveLength(12)
  // The same text, once kept aside, is the file now: only one copy of it stays.
  await versions.save({ path, content: Buffer.from('again'), by: MINA, aside: true })
  await versions.save({ path, content: Buffer.from('again'), by: ME, overwrite: true })
  expect(await onDisk()).toHaveLength((await versions.list(path)).length)
  // A cleanup that stopped midway.
  const [first = ''] = await onDisk()
  await copyFile(join(folder, first), join(folder, `900-${'a'.repeat(64)}`))
  await writeFile(join(folder, `.upload.part-${UPLOAD}`), 'half')
  await open().list(path)
  expect(await onDisk()).toHaveLength((await versions.list(path)).length)
  expect((await versions.read(path, 0)).toString()).toBe('sent\n')
})

// Longer timeout: 270 MB is written and synced, which a busy disk does slowly.
it('keeps no more than 200 MB of older texts', async () => {
  const { path, parent, versions } = await chatFile('sent\n')
  for (let edit = 1; edit <= 6; edit += 1) {
    await versions.save({ path, content: Buffer.alloc(45 << 20, edit), by: MINA, aside: true })
  }
  const folder = join(parent, 'agent-session-attachment-versions', UPLOAD)
  // Four of 45 MB, the original and the list.
  expect(await readdir(folder)).toHaveLength(6)
  expect((await versions.read(path, 6)).equals(Buffer.alloc(45 << 20, 6))).toBe(true)
}, 30_000)

it('reads a chat’s file for its agent only once somebody has written it', async () => {
  const { path, versions } = await chatFile('sent\n')
  reads.length = 0
  expect(await versions.untold(path, 'chat')).toBeNull()
  await versions.observe(path)
  expect(reads.filter((read) => read === path)).toEqual([])
  await writeFile(path, 'by a program\n')
  expect(await versions.untold(path, 'chat')).toMatchObject({ version: { revision: 1 } })
  await versions.tell(path, 'chat', 1)
  reads.length = 0
  expect(await versions.untold(path, 'chat')).toBeNull()
  expect(reads.filter((read) => read === path)).toEqual([])
})
