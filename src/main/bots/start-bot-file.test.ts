import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import { startBotFile } from './start-bot-file'

it('refuses a second chat committing an upload and keeps the bytes available to its sender', async () => {
  const root = await mkdtemp(join(tmpdir(), 'bot-chat-'))
  try {
    const store = new AgentSessionAttachmentStore(root, {
      hasSession: () => true,
      itemFileLimitMiB: () => 1
    })
    const { uploadId } = await startBotFile(store, 'home', { name: 'test.bin', byteLength: 3 })
    const owner = { uploadId, callerKey: 'bot-chat:home' }
    await store.appendChunk({ ...owner, offset: 0, contentBase64: 'YWJj' })
    await expect(store.commitUpload({ uploadId, callerKey: 'bot-chat:other' })).rejects.toThrow()
    const { path } = await store.commitUpload(owner)
    expect(await store.claimingSessions(path)).toEqual(['home'])
    expect(
      (await store.readTextChunk({ path, offset: 0, length: 3, download: true })).contentBase64
    ).toBe('YWJj')
    expect(() => startBotFile(store, 'home', { name: 'too-big.bin', byteLength: 1048577 })).toThrow(
      '1 MiB'
    )
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
