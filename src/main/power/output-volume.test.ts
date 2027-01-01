import { expect, it } from 'vitest'
import { parseOutputVolume } from './output-volume'

it('distinguishes fixed Mac outputs, amplified PipeWire and multi-channel PulseAudio', () => {
  expect(parseOutputVolume('mac', 'missing value, false')).toBe('unsupported')
  expect(parseOutputVolume('mac', '0, true')).toEqual({ level: 0, muted: true })
  expect(parseOutputVolume('wpctl', 'Volume: 1.24 [MUTED]')).toEqual({ level: 100, muted: true })
  expect(parseOutputVolume('wpctl', 'Volume: 0.35')).toEqual({ level: 35, muted: false })
  expect(
    parseOutputVolume(
      'pactl',
      'Volume: front-left: 32768 / 50% / -18 dB, front-right: 32768 / 50% / -18 dB\nMute: no'
    )
  ).toEqual({ level: 50, muted: false })
  expect(parseOutputVolume('pactl', 'Mute: yes')).toBe('absent')
})
