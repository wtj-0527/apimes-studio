import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { AgentSessionAttachmentStore } from '../agent-session-attachments/agent-session-attachment-store'
import { withChatFileTurnNotes } from './chat-file-turn-note'

const UPLOAD = '11111111-1111-4111-8111-111111111111'

async function chatWithEditedFile(run: (chat: Chat) => Promise<void>): Promise<void> {
  const parent = await mkdtemp(join(tmpdir(), 'chat-file-turn-note-'))
  try {
    const store = new AgentSessionAttachmentStore(join(parent, 'agent-session-attachments'), {
      hasSession: () => true,
      claimedUploads: async () => [UPLOAD]
    })
    const path = join(store.rootDir, UPLOAD, 'plan.md')
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, 'sent\n')
    await store.versions.keepOriginal(path)
    const edit = (text: string) =>
      store.versions.save({ path, content: Buffer.from(text), by: { by: 'host' }, overwrite: true })
    await edit('edited\n')
    const notes = withChatFileTurnNotes(undefined, {
      store: () => store,
      chat: () => ({ bot: true, cliCommand: 'apimes' })
    })
    const plan = (id: string) =>
      notes.plan('chat', { kind: 'message', role: 'user', blocks: [] }, undefined, id)
    await run({ store, notes, plan, edit })
  } finally {
    await rm(parent, { recursive: true, force: true })
  }
}
type Chat = {
  store: AgentSessionAttachmentStore
  notes: ReturnType<typeof withChatFileTurnNotes>
  plan: (id: string) => ReturnType<ReturnType<typeof withChatFileTurnNotes>['plan']>
  edit: (text: string) => Promise<unknown>
}

it('tells of an edit again when the message that told of it was taken back at once', async () => {
  await chatWithEditedFile(async ({ store, notes, plan }) => {
    const { tell } = store.versions
    let finish = (): void => {}
    const slow = new Promise<void>((resolve) => {
      finish = resolve
    })
    store.versions.tell = async (...args) => {
      await slow
      return tell.apply(store.versions, args)
    }
    const first = await plan('m1')
    expect(first?.text).toContain('version 1')
    first?.given({ instructionsRecorded: true })
    notes.unrun?.('chat', 'm1')
    const second = plan('m2')
    finish()
    expect((await second)?.text).toContain('version 1')
  })
})

it('takes back only what that message told, not what a later one did', async () => {
  await chatWithEditedFile(async ({ notes, plan, edit }) => {
    ;(await plan('m1'))?.given({ instructionsRecorded: true })
    expect(await plan('m2')).toBeNull()
    await edit('edited again\n')
    ;(await plan('m3'))?.given({ instructionsRecorded: true })
    notes.unrun?.('chat', 'm1')
    expect(await plan('m4')).toBeNull()
  })
})
