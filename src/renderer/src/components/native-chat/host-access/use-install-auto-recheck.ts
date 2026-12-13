// APIMes fork layer (docs/apimes/FORK.md): once a chat's Install opened the installer terminal, the
// chat re-reads the host's agents on its own until the agent shows up, so it never keeps saying
// "Install" after the installer finished (upstream waits for a Check again press).
import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { isApimesForkActive } from '../../../../../shared/branding/apimes-fork-mode'

export const INSTALL_RECHECK_INTERVAL_MS = 5_000
/** Installers that take longer than this are left to the Check again button. */
export const INSTALL_RECHECK_WINDOW_MS = 15 * 60_000

type RecheckTarget = {
  agent: string
  environmentId: string | null
  worktreeId: string | null
  onFound: () => void
}

function readHostAgents(target: RecheckTarget): Promise<readonly string[]> {
  const state = useAppStore.getState()
  return target.environmentId
    ? state.refreshRuntimeDetectedAgents(target.environmentId, target.worktreeId)
    : state.refreshDetectedAgents(target.worktreeId)
}

/** Starts the quiet re-reads; returns their stop. Paused while the window is hidden. */
export function startInstallAutoRecheck(
  target: RecheckTarget,
  deps: { now?: () => number; read?: (target: RecheckTarget) => Promise<readonly string[]> } = {}
): () => void {
  const now = deps.now ?? Date.now
  const read = deps.read ?? readHostAgents
  const startedAt = now()
  const state = { stopped: false, running: false }
  let uninstall: () => void = () => undefined
  const stop = (): void => {
    state.stopped = true
    uninstall()
  }
  const tick = (): void => {
    if (state.running || state.stopped) {
      return
    }
    if (now() - startedAt > INSTALL_RECHECK_WINDOW_MS) {
      stop()
      return
    }
    state.running = true
    read(target)
      .then((ids) => {
        if (!state.stopped && ids.includes(target.agent)) {
          stop()
          target.onFound()
        }
      })
      // A failed quiet read waits for the next tick; Check again still reports failures.
      .catch(() => undefined)
      .finally(() => {
        state.running = false
      })
  }
  uninstall = installWindowVisibilityInterval({
    run: tick,
    intervalMs: INSTALL_RECHECK_INTERVAL_MS
  })
  return stop
}

export function useInstallAutoRecheck(input: { opened: boolean } & RecheckTarget): void {
  const { opened, agent, environmentId, worktreeId, onFound } = input
  useEffect(
    () =>
      opened && isApimesForkActive()
        ? startInstallAutoRecheck({ agent, environmentId, worktreeId, onFound })
        : undefined,
    [opened, agent, environmentId, worktreeId, onFound]
  )
}
