import { vi } from 'vitest'
import type { RelayForegroundService } from '../../modules/apimes-relay-foreground/src'

type Timer = { at: number; run: () => void; everyMs: number | null }

/**
 * Time as Android gives it to the app: JS timers run on screen or while time is held awake, and otherwise
 * wait, overdue ones included. Alarms fire regardless. Takes over the clock and the global timers.
 */
export function androidBackground() {
  const timers = new Map<number, Timer>()
  const onTick = new Set<(tick: { round: number }) => void>()
  const onStopped = new Set<(tick: { round: number }) => void>()
  let lastTimer = 0
  let awakeUntil = 0
  let serviceRound = 0
  let alarm: { round: number; at: number } | null = null
  const state = { onScreen: true, running: false, refuses: false, awakeMs: 0 }

  const add = (run: () => void, ms = 0, everyMs: number | null = null) => {
    timers.set(++lastTimer, { at: Date.now() + ms, run, everyMs })
    return lastTimer
  }
  const remove = (id: number) => void timers.delete(id)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.stubGlobal('setTimeout', add)
  vi.stubGlobal('clearTimeout', remove)
  vi.stubGlobal('setInterval', (run: () => void, ms: number) => add(run, ms, ms))
  vi.stubGlobal('clearInterval', remove)

  const service: RelayForegroundService = {
    addListener: (event: 'onTick' | 'onStopped', listener: (tick: { round: number }) => void) => {
      const listeners = event === 'onTick' ? onTick : onStopped
      listeners.add(listener)
      return { remove: () => void listeners.delete(listener) }
    },
    start: (round) => {
      serviceRound = round
      return (state.running = !state.refuses)
    },
    stop: () => {
      state.running = false
      alarm = null
    },
    scheduleTick: (round, delayMs) => {
      alarm = { round, at: Date.now() + delayMs }
    },
    setAwake: (ms) => {
      awakeUntil = ms > 0 ? Date.now() + ms : 0
    }
  }

  const settle = () => new Promise<void>((resolve) => void setImmediate(resolve))
  const isAwake = () => Date.now() < awakeUntil

  function moveTo(time: number): void {
    state.awakeMs += Math.max(0, Math.min(time, awakeUntil) - Date.now())
    vi.setSystemTime(time)
  }

  function nextTimer(): { id: number; timer: Timer; at: number } | null {
    const [first] = [...timers].sort(([, a], [, b]) => a.at - b.at)
    if (!first || !(state.onScreen || isAwake())) {
      return null
    }
    const at = Math.max(Date.now(), first[1].at)
    return state.onScreen || at < awakeUntil ? { id: first[0], timer: first[1], at } : null
  }

  async function pass(ms: number): Promise<void> {
    const end = Date.now() + ms
    await settle()
    for (;;) {
      const next = nextTimer()
      const alarmAt = alarm ? Math.max(Date.now(), alarm.at) : Infinity
      if (Math.min(next?.at ?? Infinity, alarmAt) > end) {
        break
      }
      if (alarm && alarmAt <= (next?.at ?? Infinity)) {
        const { round } = alarm
        alarm = null
        moveTo(alarmAt)
        awakeUntil = Math.max(awakeUntil, Date.now() + 3_000)
        onTick.forEach((listener) => listener({ round }))
      } else if (next) {
        moveTo(next.at)
        if (next.timer.everyMs === null) {
          timers.delete(next.id)
        } else {
          next.timer.at = Date.now() + next.timer.everyMs
        }
        next.timer.run()
      }
      await settle()
    }
    moveTo(end)
  }

  return {
    service,
    state,
    pass,
    /** This clock's time; none of it is real. */
    now: () => Date.now(),
    wait: (ms: number) => new Promise<void>((resolve) => void add(resolve, ms)),
    isAwake,
    hasAlarm: () => alarm !== null,
    /** A tick that was already on its way to JS. */
    deliverTick: (round: number) => onTick.forEach((listener) => listener({ round })),
    endService: () => {
      state.running = false
      onStopped.forEach((listener) => listener({ round: serviceRound }))
    },
    serviceRound: () => serviceRound,
    /** An end that was already on its way to JS. */
    deliverStopped: (round: number) => onStopped.forEach((listener) => listener({ round }))
  }
}

export type AndroidBackground = ReturnType<typeof androidBackground>
