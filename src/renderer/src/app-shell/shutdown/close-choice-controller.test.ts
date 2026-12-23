import { expect, it, vi } from 'vitest'
import { createCloseChoiceController, type CloseChoice } from './close-choice-controller'
import { assessWindowCloseRunningWork } from '@/components/terminal/tab-lifecycle/window-close-running-work'

vi.mock('@/store', () => ({
  useAppStore: {
    getState: () => ({
      tabsByWorktree: { tree: [{ id: 'tab' }] },
      ptyIdsByTabId: { tab: ['local'] }
    })
  }
}))
vi.mock('@/components/terminal/tab-lifecycle/pty-running-work-probe', () => ({
  probePtyRunningWork: async (ids: string[]) => ids.map(() => ({ verdict: 'live' }))
}))
vi.mock('@/runtime/native-chat/status/structured-agent-session-status-feed', () => ({}))

function start() {
  const history: (string | boolean)[] = []
  const state: { choice: CloseChoice | null } = { choice: null }
  const request = createCloseChoiceController({
    present(choice) {
      state.choice = choice
    },
    async save(tray) {
      history.push(tray)
    },
    cancel() {
      history.push('cancel')
    },
    retry() {
      history.push('retry')
    },
    proceed({ isQuitting }) {
      history.push(isQuitting ? 'quit' : 'guard')
    }
  })
  const close = () => request({ isQuitting: false, askCloseBehavior: true })
  close()
  return { history, state, close, request }
}
it('cancel leaves the preference unset and the next close can still select tray', async () => {
  const { history, state, close } = start()
  state.choice!.cancel()
  expect(state.choice).toBeNull()
  expect(history).toEqual(['cancel'])
  close()
  await state.choice!.confirm(true)
  expect(history).toEqual(['cancel', true, 'cancel', 'retry'])
})
it('explicit quit supersedes a pending choice', async () => {
  const { history, state, request } = start()
  const saving = state.choice!.confirm(true)
  request({ isQuitting: true })
  await saving
  expect(history).toEqual([true, 'quit'])
})
it('choosing exit retains the local running-work confirmation', async () => {
  let assessment: ReturnType<typeof assessWindowCloseRunningWork> | undefined
  let choice!: CloseChoice
  let saved: boolean | undefined
  const request = createCloseChoiceController({
    present(value) {
      if (value) {
        choice = value
      }
    },
    async save(tray) {
      saved = tray
    },
    cancel() {},
    retry() {},
    proceed(data) {
      assessment = assessWindowCloseRunningWork(data)
    }
  })
  request({ isQuitting: false, askCloseBehavior: true })
  await choice.confirm(false)
  expect(saved).toBe(false)
  expect(await assessment).toEqual({ kind: 'running' })
})
