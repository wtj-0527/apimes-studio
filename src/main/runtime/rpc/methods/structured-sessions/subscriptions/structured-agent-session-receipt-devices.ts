import { isNativeChatLocalResolver } from '../../../../../../shared/native-chat/input/questions/native-chat-resolution-receipt'
import type {
  AgentJournalRenderItem,
  AgentJournalResolution
} from '../../../../../../shared/agent-session/journal/agent-session-journal-types'
import type {
  AgentSessionAttachResult,
  AgentSessionHistoryPage,
  AgentSessionHistoryResult,
  AgentSessionMutationResult,
  AgentSessionSubscribeEvent
} from '../../../../../../shared/agent-session/agent-session-wire'
import {
  BOUNDED_FRAME_CONTENT_BUDGET_BYTES,
  HISTORY_PAGE_CONTENT_BUDGET_BYTES,
  historyContentBytes,
  measureHistoryItem,
  submissionBytesByItemId
} from '../../../../../native-chat/agent-session-wire/publication/history/agent-session-history-page-bounds'
import type { RpcContext } from '../../../core'
import { ownerTypistNaming } from './structured-agent-session-owner-typist'
import { structuredCallerFor } from '../creation/structured-agent-session-gate'

type ReceiptReader = Pick<
  RpcContext,
  'runtime' | 'caller' | 'callerScope' | 'clientId' | 'clientKind'
>

function resolverDevice(
  resolvedBy: string,
  ctx: ReceiptReader
): AgentJournalResolution['resolvedByDevice'] {
  const caller = structuredCallerFor(ctx).callerKey
  const local = isNativeChatLocalResolver(resolvedBy)
  if (resolvedBy === caller || (local && isNativeChatLocalResolver(caller))) {
    return { kind: 'current' }
  }
  const name = local
    ? ctx.runtime.parts.host.readMachineName()
    : ctx.runtime.parts.host.pairedDeviceName(resolvedBy)
  return name?.trim() ? { kind: 'named', name } : undefined
}

/** Project every read afresh so historical receipts follow current pairing names. */
export function projectReceiptDeviceItem(
  item: AgentJournalRenderItem,
  ctx: ReceiptReader
): AgentJournalRenderItem {
  const named = ownerTypistNaming(ctx)?.(item.body) ?? item.body
  return withResolverDevice(named === item.body ? item : { ...item, body: named }, ctx)
}

function withResolverDevice(
  item: AgentJournalRenderItem,
  ctx: ReceiptReader
): AgentJournalRenderItem {
  const { body } = item
  if ((body.kind !== 'question' && body.kind !== 'approval') || !body.resolution.resolvedBy) {
    return item
  }
  const resolvedByDevice = resolverDevice(body.resolution.resolvedBy, ctx)
  return { ...item, body: { ...body, resolution: { ...body.resolution, resolvedByDevice } } }
}

function projectItems(
  content: Pick<AgentSessionHistoryPage, 'items' | 'submissions' | 'removedItemIds'>,
  ctx: ReceiptReader,
  budgetBytes: number
): AgentJournalRenderItem[] {
  const bytesOf = (items: AgentJournalRenderItem[]) =>
    historyContentBytes(
      items.map(measureHistoryItem),
      content.removedItemIds,
      submissionBytesByItemId(content.submissions)
    )
  const receipts = content.items.map((item) => withResolverDevice(item, ctx))
  const changed = receipts.some((item, index) => item !== content.items[index])
  // Display metadata must not consume the envelope reserve or displace existing history.
  const items = changed && bytesOf(receipts) <= budgetBytes ? receipts : content.items
  const naming = ownerTypistNaming(ctx)
  return naming ? withOwnerNamed(items, naming, budgetBytes - bytesOf(items)) : items
}

/** Names the owner on the newest messages first, as many as fit. */
function withOwnerNamed(
  items: AgentJournalRenderItem[],
  naming: NonNullable<ReturnType<typeof ownerTypistNaming>>,
  room: number
): AgentJournalRenderItem[] {
  let left = room
  const named = [...items]
  for (let index = items.length - 1; index >= 0 && left > 0; index -= 1) {
    const item = items[index]!
    const body = naming(item.body)
    if (body !== item.body && body.kind === 'message') {
      left -= Buffer.byteLength(JSON.stringify(body.typedBy))
      if (left >= 0) {
        named[index] = { ...item, body }
      }
    }
  }
  return named
}

function withOwnerNamedCards<
  T extends { queuedMessages?: AgentSessionHistoryPage['queuedMessages'] }
>(content: T, ctx: ReceiptReader): T {
  const naming = content.queuedMessages?.length ? ownerTypistNaming(ctx) : null
  return naming
    ? {
        ...content,
        queuedMessages: content.queuedMessages!.map((card) => ({
          ...card,
          body: naming(card.body)
        }))
      }
    : content
}

function projectPage(
  page: AgentSessionHistoryPage,
  ctx: ReceiptReader,
  budgetBytes = HISTORY_PAGE_CONTENT_BUDGET_BYTES
): AgentSessionHistoryPage {
  return withOwnerNamedCards({ ...page, items: projectItems(page, ctx, budgetBytes) }, ctx)
}

export function projectReceiptDeviceHistory(
  result: AgentSessionHistoryResult,
  ctx: ReceiptReader
): AgentSessionHistoryResult {
  return { ...result, page: projectPage(result.page, ctx) }
}

export function projectReceiptDeviceAttach(
  result: AgentSessionMutationResult<AgentSessionAttachResult>,
  ctx: ReceiptReader
): AgentSessionMutationResult<AgentSessionAttachResult> {
  return result.ok
    ? { ...result, value: { ...result.value, page: projectPage(result.value.page, ctx) } }
    : result
}

export function projectReceiptDeviceEvent(
  event: AgentSessionSubscribeEvent,
  ctx: ReceiptReader
): AgentSessionSubscribeEvent {
  return 'queuedMessages' in event
    ? withOwnerNamedCards(projectEventItems(event, ctx), ctx)
    : projectEventItems(event, ctx)
}

function projectEventItems<T extends AgentSessionSubscribeEvent>(event: T, ctx: ReceiptReader): T
function projectEventItems(
  event: AgentSessionSubscribeEvent,
  ctx: ReceiptReader
): AgentSessionSubscribeEvent {
  const budgetBytes =
    ctx.clientKind === 'mobile'
      ? BOUNDED_FRAME_CONTENT_BUDGET_BYTES
      : HISTORY_PAGE_CONTENT_BUDGET_BYTES
  if (event.type === 'batch') {
    return {
      ...event,
      batch: {
        ...event.batch,
        items: projectItems(event.batch, ctx, budgetBytes)
      }
    }
  }
  if (event.type === 'snapshot' || event.type === 'reset') {
    return { ...event, page: projectPage(event.page, ctx, budgetBytes) }
  }
  return event
}
