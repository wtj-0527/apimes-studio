// APIMes fork layer (docs/apimes/FORK.md): what a chat's host setup adds to upstream's
// native-chat-host-setup.ts, behind one import so that file stays within its line limit.
import { useEffect, useMemo, useRef } from 'react'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'
import { type ApimesChatSignInCopy, useApimesChatSignIns } from './apimes-chat-sign-in'
import { startInstallAutoRecheck } from './use-install-auto-recheck'
import type { NativeChatSignIn } from './native-chat-host-setup'

/** Replaces the default Sign in label and tooltip (APIMes: Sign in to APIMes). */
export type SignInCopy = ApimesChatSignInCopy

export type SetupInput = {
  /** APIMes: the chat's model, whose account decides which sign-in a failure offers. */
  model?: string
}

export type SetupSignIns = {
  /** Sign in to APIMes beside the agent's own `signIn`, for the agents APIMes routes. */
  secondarySignIn?: NativeChatSignIn | null
  /** The agent's own sign-in (its CLI login); the model picker offers it with APIMes's when it
   *  has no model. */
  agentSignIn?: NativeChatSignIn | null
}

type HostSetupInput = SetupInput & {
  agent: string
  target: RuntimeClientTarget
  worktreeId: string | null
}

/** Once Install opened the installer terminal, re-read the host's agents until it shows up,
 *  then run the install's own Check again (it closes the install and retries the chat). */
function useInstallAutoRecheck(
  input: HostSetupInput,
  install: { phase: 'install' | 'recheck'; run: () => void } | null
): void {
  const run = useRef(install?.run)
  useEffect(() => {
    run.current = install?.run
  })
  const opened = install?.phase === 'recheck'
  const { agent, worktreeId } = input
  const environmentId = input.target.kind === 'environment' ? input.target.environmentId : null
  useEffect(
    () =>
      opened && isApimesForkActive()
        ? startInstallAutoRecheck({
            agent,
            environmentId,
            worktreeId,
            onFound: () => run.current?.()
          })
        : undefined,
    [opened, agent, environmentId, worktreeId]
  )
}

/** The agent's own login and, for the agents APIMes routes, Sign in to APIMes beside it; plus
 *  the install's quiet re-reads. */
export function useHostSetup(
  input: HostSetupInput,
  agentSignIn: NativeChatSignIn | null,
  install: { phase: 'install' | 'recheck'; run: () => void } | null
): SetupSignIns & { signIn: NativeChatSignIn | null } {
  useInstallAutoRecheck(input, install)
  const { signIn, secondarySignIn } = useApimesChatSignIns(input.agent, agentSignIn, input.model)
  return useMemo(
    () => ({ signIn, secondarySignIn, agentSignIn }),
    [signIn, secondarySignIn, agentSignIn]
  )
}
