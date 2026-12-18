import { expect, it } from 'vitest'
import { manifestTooLargeRefusal } from './wsl-move-driver-plan'

it('serializes the exact legacy size failure as a move refusal without exposing its internal code', () => {
  const code = 'orcad_migration_manifest_too_large'
  const error = new Error(code)
  const refusal = manifestTooLargeRefusal(error)
  expect(refusal?.outcome).toBe('refused')
  expect(refusal?.code).toBe('wsl_move_manifest_too_large')
  expect(refusal?.message).toBeTruthy()
  expect(JSON.stringify(refusal)).not.toContain(code)
  expect(error.message).toBe(code)
  expect(manifestTooLargeRefusal(new Error(`${code}_unknown`))).toBeNull()
  expect(
    manifestTooLargeRefusal(new Error('wsl_move_manifest_too_large:Reduce the selection.'))?.message
  ).toBe('Reduce the selection.')
})
