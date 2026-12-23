export type MainProcessPreflightOptions = {
  focusExistingWindow: (request: { background?: boolean }) => void
  requestDesktopActivation: (argv?: readonly string[]) => void
}

export type StartupContinuation = false | (() => Promise<void>)
