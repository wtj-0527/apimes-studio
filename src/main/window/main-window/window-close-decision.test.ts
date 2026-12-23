import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { updateSettings } from '../../persistence/applying-settings/settings-update'
import { isWindowTeardown, shouldAskWindowCloseBehavior } from './window-close-decision'

const visible = { isVisible: () => true, isMinimized: () => false }
const desktop = {
  isServeMode: false,
  hasOpenedMainWindow: true,
  mainVisible: true,
  fullWindows: [{ kind: 'main', window: visible }]
}

it.each(['project', 'workspace', 'tab', 'bot'])('asks only after the %s pop-out closes', (kind) => {
  const withPopout = {
    ...desktop,
    fullWindows: [...desktop.fullWindows, { kind, window: visible }]
  }
  expect(shouldAskWindowCloseBehavior('linux', {}, false, withPopout)).toBe(false)
  expect(shouldAskWindowCloseBehavior('linux', {}, false, desktop)).toBe(true)
})

it('ignores hidden pop-outs but keeps minimized windows in the session', () => {
  const hidden = { isVisible: () => false, isMinimized: () => false }
  const context = {
    ...desktop,
    fullWindows: [...desktop.fullWindows, { kind: 'tab', window: hidden }]
  }
  expect(shouldAskWindowCloseBehavior('win32', {}, false, context)).toBe(true)
  hidden.isMinimized = () => true
  expect(shouldAskWindowCloseBehavior('win32', {}, false, context)).toBe(false)
})

it('never prompts a hidden main window or a persistent server', () => {
  expect(shouldAskWindowCloseBehavior('linux', {}, false, { ...desktop, mainVisible: false })).toBe(
    false
  )
  expect(shouldAskWindowCloseBehavior('linux', {}, false, { ...desktop, isServeMode: true })).toBe(
    false
  )
})

it.each([true, false])(
  'remembers an explicit tray setting of %s even when it matches the default',
  (minimizeToTrayOnClose) => {
    const state = getDefaultPersistedState(tmpdir())
    expect(shouldAskWindowCloseBehavior('win32', state.settings, false, desktop)).toBe(true)
    expect(shouldAskWindowCloseBehavior('linux', state.settings, false, desktop)).toBe(true)
    const settings = updateSettings(
      {
        state,
        scheduleSave() {},
        notifySettingsChanged() {},
        removeRetainedBlob() {},
        bumpLocalWorktreeScanGeneration() {}
      },
      { minimizeToTrayOnClose }
    )
    expect(settings).toMatchObject({ minimizeToTrayOnClose, windowCloseBehaviorChosen: true })
    expect(shouldAskWindowCloseBehavior('win32', settings, false, desktop)).toBe(false)
  }
)

it('leaves macOS and upgraded tray users alone', () => {
  expect(shouldAskWindowCloseBehavior('darwin', {}, false, desktop)).toBe(false)
  expect(
    shouldAskWindowCloseBehavior('linux', { minimizeToTrayOnClose: true }, false, desktop)
  ).toBe(false)
})
it.each(['quitting', 'installingUpdate', 'sessionEnding'])(
  'bypasses preferences during %s',
  (key) => {
    const teardown = isWindowTeardown({
      quitting: false,
      installingUpdate: false,
      sessionEnding: false,
      [key]: true
    })
    expect(shouldAskWindowCloseBehavior('win32', {}, teardown, desktop)).toBe(false)
  }
)
