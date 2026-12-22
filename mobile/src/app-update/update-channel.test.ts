import { expect, it } from 'vitest'
import { resolveUpdateChannel, updateTarget } from './update-channel'

it('keeps store installs on their store and standalone Android on the download site', () => {
  const target = (os: string, play = false, beta = () => false) =>
    updateTarget(resolveUpdateChannel(os, play, beta), (_, fallback) => fallback).url
  expect(target('android', true)).toBe(
    'https://play.google.com/store/apps/details?id=com.apimes.studio'
  )
  expect(target('android')).toContain('apimes.com/')
  expect(target('ios')).toBe('https://apps.apple.com/app/id6845332649')
  expect(target('ios', false, () => true)).toMatch(/^https:\/\/testflight\.apple\.com\/join\//)
  expect(
    target('ios', false, () => {
      throw new Error('module unavailable')
    })
  ).toBe(target('ios'))
})
