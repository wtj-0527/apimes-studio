import { useState } from 'react'
import { Download, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { attachmentBase64Ranges } from '../../../../../../shared/agent-session/agent-session-attachment-paged-read'
import { ITEM_FILE_MAX_MIB } from '../../../../../../shared/bots/item-file-limit'
import { measureProgress } from '../../../../../../shared/attachment-text/download-progress'
import type { RuntimeClientTarget } from '../../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { createChatAttachmentReader } from '../text/native-chat-text-attachment-read'
import { saveNativeChatAttachment } from './native-chat-attachment-save'

export function BotFileDownload({
  path,
  target
}: {
  path: string
  target: RuntimeClientTarget | null
}) {
  const [progress, setProgress] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const name = path.split(/[\\/]/).at(-1) || 'download'
  return (
    <Button
      variant="outline"
      className="max-w-full"
      disabled={busy}
      onClick={() => void download(path, target, name, setProgress, setBusy, setDone)}
    >
      {done ? <Check /> : <Download />}
      <span className="truncate">{name}</span>
      <span aria-live="polite">{progress}</span>
    </Button>
  )
}

async function download(
  path: string,
  target: RuntimeClientTarget | null,
  name: string,
  setProgress: (v: string) => void,
  setBusy: (v: boolean) => void,
  setDone: (v: boolean) => void
) {
  setBusy(true)
  setDone(false)
  setProgress('0%')
  const read = createChatAttachmentReader(target)
  async function* chunks() {
    const start = { bytes: 0, time: performance.now() }
    for await (const part of attachmentBase64Ranges(
      (req) => read({ ...req, download: true }),
      path,
      ITEM_FILE_MAX_MIB * 1048576,
      { download: true, concurrency: 3 }
    )) {
      yield part.base64
      const { percent, speed } = measureProgress(
        { bytes: part.offset, total: part.size },
        start,
        performance.now()
      )
      setProgress(`${percent}% · ${(speed / 1048576).toFixed(1)} MiB/s`)
    }
  }
  try {
    await saveNativeChatAttachment(name, chunks(), () => read.assertCurrent?.(), true)
    setProgress('')
    setDone(true)
  } catch (error) {
    setProgress(error instanceof Error ? error.message : String(error))
  } finally {
    setBusy(false)
  }
}
