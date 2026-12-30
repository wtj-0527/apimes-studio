import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AccountPhonesStore } from './account-phones-store'

let root = ''
let path = ''
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orca-account-phones-'))
  path = join(root, 'apimes-studio-account-phones.json')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(root, { recursive: true, force: true })
})

const phone = { accountId: 'ada', sessionId: 'rtf_phone', phoneKey: 'k' }
const isSaved = async (asked = phone): Promise<boolean> => {
  const store = new AccountPhonesStore(root)
  await store.load()
  return store.isApproved(asked)
}

it('forgets a removed phone on disk once the disk takes it again', async () => {
  const store = new AccountPhonesStore(root)
  await store.approve(phone)
  expect(await isSaved()).toBe(true)
  renameSync(path, `${path}.kept`)
  mkdirSync(path)
  void store.forgetApprovedSessions([phone.sessionId])
  expect(store.isApproved(phone)).toBe(false)
  expect(await store.keptRemoval(phone.sessionId)).toBe(false)
  rmSync(path, { recursive: true })
  renameSync(`${path}.kept`, path)
  expect(await isSaved()).toBe(true)
  // The app quits before the next try was due.
  await store.finalSave()
  expect(await isSaved()).toBe(false)
  expect(await store.keptRemoval(phone.sessionId)).toBe(true)
})

it('tries at once again when saving a removal failed', async () => {
  const store = new AccountPhonesStore(root)
  await store.approve(phone)
  renameSync(path, `${path}.kept`)
  mkdirSync(path)
  await store.forgetApprovedSessions([phone.sessionId])
  rmSync(path, { recursive: true })
  renameSync(`${path}.kept`, path)
  expect(await store.keptRemoval(phone.sessionId)).toBe(true)
  expect(await isSaved()).toBe(false)
})

// Windows has no file mode that stops its owner reading, and root reads anything.
it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'never writes over a file it could not read, nor allows again from it a phone removed meanwhile',
  async () => {
    const other = { ...phone, sessionId: 'rtf_other' }
    // As versions before wrote it, with a list of phones refused for good.
    const earlier = JSON.stringify({
      removed: [{ accountId: 'ada', sessionId: 'rtf_first', signedOut: false }],
      approved: [phone, other],
      announced: [],
      emailed: []
    })
    writeFileSync(path, earlier)
    chmodSync(path, 0o000)
    const store = new AccountPhonesStore(root)
    await store.load()
    await store.forgetApprovedSessions([phone.sessionId])
    chmodSync(path, 0o600)
    expect(readFileSync(path, 'utf8')).toBe(earlier)
    await store.retrySave()
    expect(store.isApproved(phone)).toBe(false)
    expect([await isSaved(), await isSaved(other)]).toEqual([false, true])
  }
)
