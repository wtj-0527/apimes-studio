import type { OpenFile } from '@/store/slices/editor/types/open-file'

/** The picked editor, `source` or the default app; null when the user backs out, undefined when there was nothing to ask. */
type OpenFileQuestion = (
  filePath: string,
  readOnly: boolean
) => Promise<string | null | undefined> | undefined

type OpenedFile = Pick<
  OpenFile,
  'filePath' | 'relativePath' | 'worktreeId' | 'runtimeEnvironmentId' | 'externalSshTargetId'
>
type DefaultAppOpen = (file: OpenedFile) => Promise<void>

let question: OpenFileQuestion | undefined
let defaultAppOpen: DefaultAppOpen | undefined

// Why registered: the plugin list reads the app store, which is built from the slice that asks.
export function setOpenFileQuestion(ask: OpenFileQuestion): void {
  question = ask
}

export const askBeforeOpen: OpenFileQuestion = (filePath, readOnly) =>
  question?.(filePath, readOnly)

/** Registered by the menu that offers the default app, so the store needs nothing from the components. */
export function setDefaultAppOpen(open: DefaultAppOpen): void {
  defaultAppOpen = open
}

export async function openAnsweredWithDefaultApp(file: OpenedFile): Promise<void> {
  await defaultAppOpen?.(file)
}
