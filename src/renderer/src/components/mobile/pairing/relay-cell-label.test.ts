import { afterEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../../shared/branding/mes-fork-mode'
import { relayCellLabel } from './MobilePairingConnectionOptions'

afterEach(() => setMesUpstreamTestMode(true))

it('shows no relay host in APIMes Studio', () => {
  setMesUpstreamTestMode(false)
  expect(relayCellLabel('wss://relay.apimes.com/cell')).toBeNull()
})

it('keeps upstream’s relay cell line', () => {
  setMesUpstreamTestMode(true)
  expect(relayCellLabel('wss://cell-1.example.com/x')).toBe('cell-1.example.com')
  expect(relayCellLabel(undefined)).toBeNull()
})
