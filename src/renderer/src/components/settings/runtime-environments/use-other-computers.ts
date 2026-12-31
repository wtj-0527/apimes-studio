import { createNonSecureContextUuid } from '#shared/identifiers/non-secure-context-uuid'
import { useCallback, useEffect, useRef, useState } from 'react'
import { DesktopJoin } from '#shared/apimes/desktop-join'
import type { DesktopView, OtherComputer } from '#shared/apimes/desktop-remote'
import { installWindowVisibilityInterval } from '@/lib/window-activity/window-visibility-interval'
import { desktopRequest, refreshDesktopAccess } from './desktop-access'

const REFRESH_MS = 20_000

export type OtherComputersState = {
  /** Undefined until known, and where computers can't open each other. */
  computers?: OtherComputer[]
  /** Only a new sign-in here can connect to them directly. */
  signInAgain?: boolean
  refresh: () => void
}

/** The account's other computers, read while Settings shows them. */
export function useOtherComputers({ enabled, account }: DesktopView): OtherComputersState {
  const [known, setKnown] = useState<{ account?: string } & Omit<OtherComputersState, 'refresh'>>(
    {}
  )
  const read = useRef<() => void>(() => {})
  useEffect(() => {
    if (!enabled || !account) {
      return
    }
    let stopped = false
    let reading = false
    const load = async (): Promise<void> => {
      if (reading) {
        return
      }
      reading = true
      const { computers, signInAgain, error } = await desktopRequest({ action: 'computers' })
      reading = false
      // One failed read keeps the rows; the next one corrects them.
      if (!stopped && !error) {
        setKnown({ account, computers, signInAgain })
      }
    }
    read.current = () => void load()
    void load()
    const stop = installWindowVisibilityInterval({
      run: () => void load(),
      intervalMs: REFRESH_MS
    })
    return () => {
      stopped = true
      stop()
    }
  }, [enabled, account])
  const refresh = useCallback(() => read.current(), [])
  const shown = enabled && known.account === account
  return {
    computers: shown ? known.computers : undefined,
    signInAgain: shown && known.signInAgain === true,
    refresh
  }
}

type Connect = (id: string, signal: AbortSignal) => Promise<boolean>
export type ConnectingComputer = { id: string; error?: string }

/** One connection to another computer at a time. */
export function useConnectComputer(connect: Connect, trial: boolean, refresh: () => void) {
  const [current, setCurrent] = useState<ConnectingComputer | null>(null)
  const join = useRef<DesktopJoin | null>(null)
  useEffect(() => () => join.current?.cancel(), [])
  const cancel = (): void => {
    join.current?.cancel()
    join.current = null
    setCurrent(null)
  }
  const start = (id: string, same?: boolean): void => {
    join.current?.cancel()
    const attempt = new DesktopJoin()
    join.current = attempt
    setCurrent({ id })
    const target = {
      action: 'open',
      computerId: id,
      trial,
      ...(same === undefined ? {} : { same }),
      token: createNonSecureContextUuid()
    } as const
    void attempt.submit(target, desktopRequest, connect, (error) => {
      if (join.current !== attempt) {
        return
      }
      join.current = null
      setCurrent(error ? { id, error } : null)
      refresh()
      void refreshDesktopAccess()
    })
  }
  return { current, start, cancel }
}
