import { CLEAN_FRAME_CAPTURE_BUDGET_MS } from '../../../browser/cdp/screencast/browser-screencast-clean-frame'
import type { ActiveBrowserScreencastPage } from './browser-screencast-contracts'
export function cleanFrameEmitter(pages: Map<string, ActiveBrowserScreencastPage>) {
  let marks = 0 /** Streams a post-teardown marked frame; returns mark, undefined if unstreamed, or null on failure/abort. */
  return async function emitCleanFrame(
    browserPageId: string,
    signal?: AbortSignal,
    timeoutMs = CLEAN_FRAME_CAPTURE_BUDGET_MS
  ): Promise<number | null | undefined> {
    const active = pages.get(browserPageId)
    if (!active?.session || active.stopping) {
      return undefined
    }
    if (timeoutMs <= 0 || signal?.aborted) {
      return null
    }
    const cleanMark = ++marks
    const emitted = await active.session.emitCleanFrame(cleanMark, { signal, timeoutMs })
    return emitted ? cleanMark : null
  }
}
