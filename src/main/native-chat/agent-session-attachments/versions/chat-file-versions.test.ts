import { mkdir, mkdtemp, readFile, readdir, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type * as FsPromises from 'node:fs/promises'
import { getDiskBaselineSignature } from '#shared/file-write/disk-baseline-signature'
import { attachmentContentUploadId } from '../agent-session-attachment-content-id'

// The nth change to the disk fails, as a crash or a full disk there would.
const fault = vi.hoisted(() => ({ after: -1 }))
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
    rename: async (...args: Parameters<typeof fs.rename>) => {
      step()
      return fs.rename(...args)
    },
    open: async (...args: Parameters<typeof fs.open>) => {
      if (args[1] === 'wx') {
        step()
      }
      return fs.open(...args)
    }
  }
})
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
  await writeFile(path, sent)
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
    ).rejects.toThrow('This chat file can’t be edited')
  }
  expect(await readFile(outside, 'utf8')).toBe('secret')
  expect((await readFile(shared)).equals(bytes)).toBe(true)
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
