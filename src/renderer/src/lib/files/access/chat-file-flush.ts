// Unsaved edits of chat files go up before a message does, so its agent reads what the person sees.
let flush: (() => Promise<void>) | null = null

export function registerChatFileFlush(run: () => Promise<void>): () => void {
  flush = run
  return () => {
    if (flush === run) {
      flush = null
    }
  }
}

/** Waits for them, but never long: a message is sent even when its files can't be. */
export async function saveChatFilesBeforeSending(maxMs = 2_000): Promise<void> {
  if (flush) {
    await Promise.race([
      flush().catch(() => {}),
      new Promise<void>((resolve) => window.setTimeout(resolve, maxMs))
    ])
  }
}
