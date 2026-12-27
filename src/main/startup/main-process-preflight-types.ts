import type { DesktopActivationRequest } from './serve-launch/serve-desktop-activation'
import type { SecondInstanceLaunchKind } from './profile-startup/single-instance-lock'

export type MainProcessPreflightOptions = {
  focusExistingWindow: (request: DesktopActivationRequest) => void
  requestDesktopActivation: (
    argv?: readonly string[],
    launchKind?: SecondInstanceLaunchKind
  ) => void
}

export type StartupContinuation = false | (() => Promise<void>)
