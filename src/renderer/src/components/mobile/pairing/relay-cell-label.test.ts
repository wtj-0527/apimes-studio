import { afterEach, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../../../../shared/branding/apimes-fork-mode'
import { relayCellLabel } from './MobilePairingConnectionOptions'

afterEach(() => setApimesUpstreamTestMode(true))

it('shows no relay host in APIMes Studio', () => {
  setApimesUpstreamTestMode(false)
  expect(relayCellLabel('wss://relay.apimes.com/cell')).toBeNull()
})

it('keeps upstream’s relay cell line', () => {
  setApimesUpstreamTestMode(true)
  expect(relayCellLabel('wss://cell-1.example.com/x')).toBe('cell-1.example.com')
  expect(relayCellLabel(undefined)).toBeNull()
})
