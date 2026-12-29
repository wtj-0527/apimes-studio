import { applyApimesBrand, mobileAppName } from '../branding/apimes-brand'

const NEEDS_ATTENTION = 'An agent needs your attention. Open Orca to view.'
const FINISHED = 'An agent finished. Open Orca to view.'
const NEW_NOTIFICATION = 'New notification. Open Orca to view.'
const FIXED_BODIES: readonly string[] = [NEEDS_ATTENTION, FINISHED, NEW_NOTIFICATION]

type PushCopy = { title: string; body: string }

/** An alert that says nothing about the work, for private and question alerts. */
export function redactedMobilePushCopy(source: string, agentState: string | null): PushCopy {
  const body =
    source !== 'agent-task-complete'
      ? NEW_NOTIFICATION
      : agentState === 'needs-input'
        ? NEEDS_ATTENTION
        : FINISHED
  return { title: mobileAppName(), body: applyApimesBrand(body) }
}

/** Renames only the fixed alerts of a computer on an earlier version; other words are the user's. */
export function mobilePushCopyInAppName(copy: PushCopy): PushCopy {
  return copy.title === 'Orca' && FIXED_BODIES.includes(copy.body)
    ? { title: mobileAppName(), body: applyApimesBrand(copy.body) }
    : copy
}
