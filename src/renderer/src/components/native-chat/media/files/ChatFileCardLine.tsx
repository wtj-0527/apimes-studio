import { TransferLine } from '@/components/transfer-progress/TransferLine'
import type { BotFileDownloadState } from './bot-file-download-store'

/** What a chat file's card says under the name: how its save is going, else `meta`. */
export function ChatFileCardLine({
  state,
  meta
}: {
  state: BotFileDownloadState
  meta: string
}): React.ReactNode {
  return state.status === 'running' && (state.total > 0 || state.bytes > 0) ? (
    <TransferLine bytes={state.bytes} total={state.total} />
  ) : (
    meta
  )
}
