// The line each chat keeps of an edit to one of its files, which every open client follows.
import { basename } from 'node:path'
import {
  CHAT_FILE_EDIT_FRAME_KIND,
  type ChatFileEdit,
  type ChatFileWriter
} from '../../../shared/chat-files/chat-file-edit'
import type { AgentJournalPlainStatusItem } from '../../../shared/agent-session/journal/agent-session-journal-types'
import { AGENT_SESSION_TURN_NOTICE_PRESENTATION } from '../../../shared/agent-session/journal/agent-session-turn-notice'
import type { AgentSessionAttachmentStore } from '../agent-session-attachments/agent-session-attachment-store'
import type { ChatFileChange } from '../agent-session-attachments/versions/chat-file-versions'
import { journalPayload } from '../agent-session-journal/item-lifecycle/journal-payload-bounds'

export type WriteChatRow = (
  sessionId: string,
  clientMessageId: string,
  body: AgentJournalPlainStatusItem
) => Promise<void>

/** Older clients print this line as it is. */
function editText({ name, by }: ChatFileEdit): string {
  if (by.by === 'device' && by.account) {
    return `${by.account} edited “${name}”`
  }
  return by.by === 'agent'
    ? `The agent edited “${name}”`
    : by.by === 'outside'
      ? `“${name}” was changed by another program`
      : `“${name}” was edited`
}

const writerKey = (by: ChatFileWriter): string =>
  by.by === 'device' ? `device:${by.accountId ?? by.deviceId}` : by.by

/** Writes each change to every chat holding the file until the returned stop runs. */
export function writeChatFileEditRows(
  store: Pick<AgentSessionAttachmentStore, 'uploadClaims' | 'versions'>,
  write: WriteChatRow
): () => void {
  const note = async ({ path, uploadId, version, told }: ChatFileChange): Promise<void> => {
    const edit: ChatFileEdit = {
      path,
      name: basename(path),
      revision: version.revision,
      at: version.at,
      by: version.by
    }
    const body: AgentJournalPlainStatusItem = {
      kind: 'status',
      text: editText(edit),
      presentation: AGENT_SESSION_TURN_NOTICE_PRESENTATION,
      providerFrame: {
        provider: 'orca',
        kind: CHAT_FILE_EDIT_FRAME_KIND,
        payload: journalPayload(JSON.stringify(edit))
      }
    }
    for (const sessionId of await store.uploadClaims(uploadId)) {
      // One line per person until the agent hears of it; the next edit then starts another.
      const id = `chat-file-edit:${uploadId}:${told[sessionId] ?? 0}:${writerKey(version.by)}`
      await write(sessionId, id, body).catch((error: unknown) =>
        console.warn('[chat-files] could not note an edit in its chat', error)
      )
    }
  }
  let last: Promise<void> = Promise.resolve()
  return store.versions.onChanged((change) => {
    last = last
      .then(() => note(change))
      .catch((error: unknown) => console.warn('[chat-files] could not note an edit', error))
  })
}
