import { tmpdir } from 'node:os'
import { expect, it } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/orca-profiles/constants'
import { updateSettings } from '../../persistence/applying-settings/settings-update'
import { isWindowTeardown, shouldAskWindowCloseBehavior } from './window-close-decision'

it.each([true, false])(
  'remembers an explicit tray setting of %s even when it matches the default',
  (minimizeToTrayOnClose) => {
    const state = getDefaultPersistedState(tmpdir())
    expect(shouldAskWindowCloseBehavior('win32', state.settings, false)).toBe(true)
    expect(shouldAskWindowCloseBehavior('linux', state.settings, false)).toBe(true)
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
    expect(shouldAskWindowCloseBehavior('win32', settings, false)).toBe(false)
  }
)

it('leaves macOS and upgraded tray users alone', () => {
  expect(shouldAskWindowCloseBehavior('darwin', {}, false)).toBe(false)
  expect(shouldAskWindowCloseBehavior('linux', { minimizeToTrayOnClose: true }, false)).toBe(false)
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
    expect(shouldAskWindowCloseBehavior('win32', {}, teardown)).toBe(false)
  }
)
