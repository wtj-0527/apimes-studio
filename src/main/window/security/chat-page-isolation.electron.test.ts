import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runElectronFixture } from '../../browser/electron-fixtures/electron-fixture-run'

// Boots a real Electron: origins, policies, frame navigation and process isolation are Chromium's.
it('runs a chat page’s own scripts, which reach neither the app nor the network, nor freeze it', async () => {
  const result = await runElectronFixture(
    join(import.meta.dirname, 'testing/chat-page-electron-fixture.ts')
  )
  const isolated = {
    before: '第一页',
    clicked: '第二页',
    reached: {
      hostDocument: 'SecurityError',
      hostApi: 'SecurityError',
      origin: 'null',
      popup: 'null',
      childWindow: 'SecurityError',
      fetched: 'TypeError',
      image: 'refused'
    },
    edited: '改过的',
    hostWhileLooping: 'host answers'
  }
  expect(result.output, `${result.stdout}\n${result.stderr}`).toEqual({
    results: [isolated, isolated],
    requests: []
  })
}, 60_000)
