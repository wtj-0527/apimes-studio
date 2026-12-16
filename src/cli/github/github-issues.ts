// `orca github read|comment|label|close`: a bot's GitHub issue verbs, as the APIMes Connector app,
// through its host and the connector. A bot whose owner approves its GitHub writes gets each one
// held on a Needs you item instead; it goes, word for word, once the owner approves it there.
import { readInjectedAgentSessionId } from '../../shared/agent-session/lifecycle/launch/agent-session-caller-env'
import type { ConnectorActionArgs } from '../../shared/connector-action-contract'
import type { CommandHandler, HandlerContext } from '../dispatch/dispatch'
import {
  getOptionalPositiveIntegerFlag,
  getPresentStringFlag,
  getRequiredStringFlag
} from '../arguments/flags'
import { printResult } from '../output/command-result-output'
import { RuntimeClientError } from '../runtime/connection/types'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { callAct } from '../slack/slack'
import { newPostId } from '../slack/slack-action-files'
import { readMessageText } from '../slack/slack-action-args'
import { formatActionResult, type ActionResult } from '../slack/slack-action-format'

type Fields = NonNullable<ConnectorActionArgs['fields']>
type Held = ActionResult & { held?: true; item?: number }

function sessionOf(): string {
  const sessionId = readInjectedAgentSessionId()
  if (!sessionId) {
    throw new RuntimeClientError(
      'not_a_bot_session',
      "This isn't a bot's chat. `orca github` acts as a bot: run it from a bot's chat or one of its automation runs."
    )
  }
  return sessionId
}

/** A comma-separated or repeated label flag, each label once. */
function labels(flags: HandlerContext['flags'], name: string): string[] | undefined {
  const value = getPresentStringFlag(flags, name)
  if (value === undefined) {
    return undefined
  }
  const list = [
    ...new Set(
      value
        .split(',')
        .map((label) => label.trim())
        .filter(Boolean)
    )
  ]
  if (list.length === 0 || list.length > 10) {
    throw new RuntimeClientError(
      'invalid_argument',
      `--${name} takes 1 to 10 labels, comma-separated.`
    )
  }
  return list
}

function state(flags: HandlerContext['flags'], close: string, notPlanned: string): Fields['state'] {
  if (flags.has(close) && flags.has(notPlanned)) {
    throw new RuntimeClientError(
      'invalid_argument',
      `Pass --${close} or --${notPlanned}, not both.`
    )
  }
  return flags.has(notPlanned) ? 'not_planned' : flags.has(close) ? 'closed' : undefined
}

function fieldsOf(parts: Fields): Fields | undefined {
  const fields = Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== undefined))
  return Object.keys(fields).length > 0 ? fields : undefined
}

function print(verb: 'read' | 'post', answer: RuntimeRpcSuccess<ActionResult>, json: boolean) {
  printResult<Held>(answer, json, (value) =>
    value.held
      ? (value.note ?? 'Held for your owner’s approval.')
      : value.target || value.messages
        ? formatActionResult(verb, value)
        : 'Done.'
  )
}

function write(
  build: (
    flags: HandlerContext['flags'],
    cwd: string
  ) => Promise<{
    verb: 'post' | 'set'
    args: ConnectorActionArgs
  }>
): CommandHandler {
  return async ({ flags, client, json, cwd }) => {
    const sessionId = sessionOf()
    const ref = getRequiredStringFlag(flags, 'ref')
    const why = getPresentStringFlag(flags, 'why')
    const { verb, args } = await build(flags, cwd)
    const answer = await callAct(client, { sessionId, verb, ref, args, ...(why ? { why } : {}) })
    print('post', answer, json)
  }
}

const read: CommandHandler = async ({ flags, client, json }) => {
  const limit = getOptionalPositiveIntegerFlag(flags, 'limit')
  const before = getPresentStringFlag(flags, 'before')
  const answer = await callAct(client, {
    sessionId: sessionOf(),
    verb: 'read',
    ref: getRequiredStringFlag(flags, 'ref'),
    args: { ...(limit ? { limit: Math.min(limit, 100) } : {}), ...(before ? { before } : {}) }
  })
  print('read', answer, json)
}

export const GITHUB_ISSUE_HANDLERS: Record<string, CommandHandler> = {
  'github read': read,
  'github comment': write(async (flags, cwd) => {
    const fields = fieldsOf({
      addLabels: labels(flags, 'label'),
      removeLabels: labels(flags, 'unlabel'),
      state: state(flags, 'close', 'close-not-planned')
    })
    return {
      verb: 'post',
      args: {
        text: await readMessageText(flags, cwd, true),
        postId: newPostId(),
        ...(fields ? { fields } : {})
      }
    }
  }),
  'github label': write(async (flags) => {
    const fields = fieldsOf({
      addLabels: labels(flags, 'add'),
      removeLabels: labels(flags, 'remove')
    })
    if (!fields) {
      throw new RuntimeClientError('invalid_argument', 'Pass --add, --remove or both.')
    }
    return { verb: 'set', args: { fields } }
  }),
  'github close': write(async (flags) => ({
    verb: 'set',
    args: {
      fields: {
        state: flags.has('not-planned') ? 'not_planned' : 'closed',
        ...(labels(flags, 'label') ? { addLabels: labels(flags, 'label') } : {})
      }
    }
  }))
}
