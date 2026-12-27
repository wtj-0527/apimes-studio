import { mkdtemp, rm, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it, expect } from 'vitest'
import { AgentSessionAttachmentStore } from '../native-chat/agent-session-attachments/agent-session-attachment-store'
import { attachmentDownloadChunkSchema } from '../../shared/attachment-text/attachment-download-chunk'
import { copyLocalAttachmentToStore } from './chats/bot-attachment-images'

it('applies the current item limit to a stored APK without increasing preview or image limits', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'item-file-'))
  try {
    let limit: number | undefined
    const store = new AgentSessionAttachmentStore(join(dir, 'agent-session-attachments'), {
      hasSession: () => true,
      itemFileLimitMiB: () => limit
    })
    const apk = join(dir, 'test.apk')
    await writeFile(apk, 'test')
    await truncate(apk, 135 * 1024 * 1024)
    const copy = (path: string) =>
      copyLocalAttachmentToStore(store, path, () => new Error('refused'), true)
    await expect(copy(apk)).rejects.toThrow('refused')
    limit = 256
    const path = await copy(apk)
    const request = { path, offset: 0, length: 4 }
    await expect(store.readTextChunk(request)).rejects.toThrow()
    const chunk = await store.readTextChunk({ ...request, download: true })
    expect(attachmentDownloadChunkSchema.parse(chunk)).toMatchObject({
      size: 141557760,
      contentBase64: 'dGVzdA=='
    })
    expect(
      attachmentDownloadChunkSchema.safeParse({ ...chunk, fileLimitBytes: 52428800 }).success
    ).toBe(false)
    const image = await store.storeWith('large.png', async (part) => {
      await writeFile(part, '')
      await truncate(part, 52428801)
    })
    await expect(store.readTextChunk({ ...request, path: image, download: true })).rejects.toThrow()
    limit = 257
    await expect(store.readTextChunk({ ...request, download: true })).rejects.toThrow()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
