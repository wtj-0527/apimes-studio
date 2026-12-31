/** The picked editor, `source` or the default app; null when the user backs out, undefined when there was nothing to ask. */
type OpenFileQuestion = (
  filePath: string,
  readOnly: boolean
) => Promise<string | null | undefined> | undefined

let question: OpenFileQuestion | undefined

// Why registered: the plugin list reads the app store, which is built from the slice that asks.
export function setOpenFileQuestion(ask: OpenFileQuestion): void {
  question = ask
}

export const askBeforeOpen: OpenFileQuestion = (filePath, readOnly) =>
  question?.(filePath, readOnly)
