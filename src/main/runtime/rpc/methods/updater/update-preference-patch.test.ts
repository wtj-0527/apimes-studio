import { expect, it } from 'vitest'
import { UpdaterPreferencesParams } from '../../../../../shared/rpc-contract/updater/updater-params'
import { updatePreferencePatch } from './update-preference-patch'

it('accepts only a single supported update setting and normalizes the legacy automatic flag', () => {
  const policy = { mode: 'editable', delayLocked: false } as const
  for (const input of [
    { mode: 'auto', shell: 'x' },
    { mode: 'off', delayDays: 0 },
    { mode: 'unknown' },
    { automaticUpdates: true },
    { delayDays: 2 },
    { delayDays: -1 },
    { delayDays: '7' },
    {}
  ]) {
    expect(UpdaterPreferencesParams.safeParse(input).success).toBe(false)
  }
  for (const mode of ['auto', 'notify', 'off']) {
    expect(updatePreferencePatch(policy, UpdaterPreferencesParams.parse({ mode }))).toEqual({
      automaticUpdateMode: mode,
      automaticUpdates: mode === 'auto'
    })
  }
  for (const delayDays of [0, 1, 3, 7, 14, 30]) {
    expect(updatePreferencePatch(policy, UpdaterPreferencesParams.parse({ delayDays }))).toEqual({
      updateDelayDays: delayDays
    })
  }
})
it('enforces independent policy locks even when a phone sends a stale choice', () => {
  const forced = { mode: 'forced', delayLocked: false } as const
  const minimum = { mode: 'minimum', delayLocked: true } as const
  expect(() => updatePreferencePatch(undefined, { mode: 'auto' })).toThrow('update_settings_locked')
  expect(() => updatePreferencePatch(forced, { mode: 'notify' })).toThrow('update_settings_locked')
  expect(() => updatePreferencePatch({ ...forced, mode: 'disabled' }, { delayDays: 7 })).toThrow(
    'update_settings_locked'
  )
  expect(() => updatePreferencePatch(minimum, { mode: 'off' })).toThrow('update_settings_locked')
  expect(() => updatePreferencePatch(minimum, { delayDays: 0 })).toThrow('update_settings_locked')
  expect(updatePreferencePatch(minimum, { mode: 'notify' })).toEqual({
    automaticUpdateMode: 'notify',
    automaticUpdates: false
  })
  expect(updatePreferencePatch(forced, { delayDays: 1 })).toEqual({ updateDelayDays: 1 })
})
