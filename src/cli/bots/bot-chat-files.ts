import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import { AGENT_SESSION_ATTACHMENT_CHUNK_BYTES } from '../../shared/agent-session/agent-session-attachments'
import { CONNECTOR_REPLY_MAX_FILES } from '../../shared/connector-action-contract'
import { getOptionalStringFlag, getPresentNonBlankRepeatedStringFlag } from '../arguments/flags'
import type { CommandHandler } from '../dispatch/dispatch'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { printResult } from '../output/command-result-output'
import { localFile } from '../slack/slack-action-files'
import { readMessageText } from '../slack/slack-action-args'

export const sendChatFiles: CommandHandler = async ({ client, flags, cwd, json }) => {
  const sessionId = readInjectedAgentSessionId()
  const paths = getPresentNonBlankRepeatedStringFlag(flags, 'file')
  if (
    !sessionId ||
    !paths.length ||
    paths.length > CONNECTOR_REPLY_MAX_FILES ||
    ['choice', 'note', 'react', 'card-file', 'leave-thread'].some((k) => flags.has(k))
  ) {
    throw new RuntimeClientError(
      'invalid_argument',
      `In a Bot chat use --chat with 1–${CONNECTOR_REPLY_MAX_FILES} files and optional --text.`
    )
  }
  const update = getOptionalStringFlag(flags, 'update')
  const text = (await readMessageText(flags, cwd, false)) ?? ''
  const base = Number(getOptionalStringFlag(flags, 'base') ?? Number.NaN)
  if (
    update !== undefined &&
    (paths.length !== 1 || text || !Number.isSafeInteger(base) || base < 0)
  ) {
    throw new RuntimeClientError(
      'invalid_argument',
      'Use --chat --update <chat file> --file <new file> --base <version>, with the version you last read (0 as you sent it).'
    )
  }
  if (update === undefined && flags.has('base')) {
    throw new RuntimeClientError('invalid_argument', '--base goes with --update.')
  }
  const files = await Promise.all(paths.map((path) => localFile(cwd, path)))
  const uploads: string[] = []
  try {
    for (const file of files) {
      const {
        result: { uploadId }
      } = await client.call<
        Extract<RpcResultByMethod['connector.chatFiles'], { uploadId: string }>
      >('connector.chatFiles', {
        sessionId,
        action: { kind: 'start', name: file.name, byteLength: file.size }
      })
      uploads.push(uploadId)
      let offset = 0
      for await (const chunk of createReadStream(file.path, {
        highWaterMark: AGENT_SESSION_ATTACHMENT_CHUNK_BYTES
      })) {
        const bytes = Buffer.from(chunk)
        await client.call('connector.chatFiles', {
          sessionId,
          action: { kind: 'append', uploadId, offset, contentBase64: bytes.toString('base64') }
        })
        offset += bytes.length
      }
    }
    const [uploadId] = uploads
    if (update !== undefined && uploadId !== undefined) {
      const updated = await client.call<
        Extract<RpcResultByMethod['connector.chatFiles'], { version: number }>
      >('connector.chatFiles', {
        sessionId,
        action: { kind: 'update', uploadId, path: update, base }
      })
      printResult(updated, json, ({ path, version, merged }) =>
        merged
          ? `Updated the chat file to version ${version}, merged with someone else's changes. Read ${path} again.`
          : `Updated the chat file to version ${version}.`
      )
      return
    }
    const sent = await client.call<
      Extract<RpcResultByMethod['connector.chatFiles'], { files: number }>
    >('connector.chatFiles', {
      sessionId,
      action: { kind: 'send', uploads, text, replyId: randomUUID() }
    })
    printResult(sent, json, ({ files: count, paths: stored = [] }) =>
      [
        `Sent ${count} file(s) to this chat.`,
        ...stored.map((path) => `Chat file: ${path}`),
        ...(stored.length > 0
          ? [
              'To change one, use --chat --update <chat file> --file <new file> --base 0. Never write to its path: people edit it too.'
            ]
          : [])
      ].join('\n')
    )
  } catch (error) {
    await Promise.allSettled(
      uploads.map((uploadId) =>
        client.call('connector.chatFiles', { sessionId, action: { kind: 'abort', uploadId } })
      )
    )
    throw error
  }
}
