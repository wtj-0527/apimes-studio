import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import {
  resolveBrowserStandaloneAddress,
  trackBrowserSignInTrail
} from '../guest-lifecycle/navigation/browser-sign-in-trail'

vi.mock('electron', () => ({}))

const STEP = 'https://github.com/sessions/two-factor/webauthn'

function openTab() {
  let current = ''
  const emitter = new EventEmitter()
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only the members the trail reads.
  const guest = Object.assign(emitter, { getURL: () => current }) as unknown as WebContents
  trackBrowserSignInTrail(guest)
  return {
    /** Loads the first address, following redirects through the rest. */
    load(startedBy: 'person' | 'page', first: string, ...redirects: string[]): void {
      emitter.emit('did-start-navigation', {
        url: first,
        isMainFrame: true,
        isSameDocument: false,
        initiator: startedBy === 'page' ? {} : null
      })
      current = first
      for (const url of redirects) {
        emitter.emit('did-redirect-navigation', { url, isMainFrame: true })
        current = url
      }
      emitter.emit('did-navigate', {}, current)
    },
    address: () => resolveBrowserStandaloneAddress(guest)
  }
}

it('opens the sign-in page, not the step, and returns to the page first asked for', () => {
  const tab = openTab()
  tab.load(
    'person',
    'https://github.com/acme/private',
    'https://github.com/login?return_to=https%3A%2F%2Fgithub.com%2Facme%2Fprivate'
  )
  tab.load('page', 'https://github.com/session', STEP)
  // Reloading the step keeps the way back.
  tab.load('person', STEP)
  expect(tab.address()).toEqual({
    openUrl: 'https://github.com/login',
    returnUrl: 'https://github.com/acme/private'
  })
})

it('falls back to the front page for a step whose sign-in it never saw', () => {
  const tab = openTab()
  tab.load('person', STEP)
  expect(tab.address()).toEqual({
    openUrl: 'https://github.com/',
    returnUrl: 'https://github.com/'
  })
})

it('recognises an unnamed step by the sign-in page before it, and forgets once past it', () => {
  const tab = openTab()
  tab.load('person', 'https://shop.example.com/cart')
  tab.load('person', 'https://shop.example.com/signin?tenant=acme&next=%2Fcart')
  tab.load('page', 'https://shop.example.com/signin', 'https://shop.example.com/confirm-it-is-you')
  expect(tab.address()).toEqual({
    openUrl: 'https://shop.example.com/signin?tenant=acme',
    returnUrl: 'https://shop.example.com/cart'
  })
  tab.load('person', 'https://shop.example.com/home')
  expect(tab.address()?.openUrl).toBe('https://shop.example.com/home')
})

it('never hands over a one-time address', () => {
  const tab = openTab()
  tab.load('person', 'https://id.example.com/u/login?state=abc')
  expect(tab.address()?.openUrl).toBe('https://id.example.com/')
})

it('returns to the page a form or another site signed in from, not to the form itself', () => {
  const form = openTab()
  form.load('person', 'https://github.com/acme/repo')
  form.load('page', 'https://github.com/acme/repo/star', 'https://github.com/login')
  expect(form.address()?.returnUrl).toBe('https://github.com/acme/repo')
  const app = openTab()
  app.load('person', 'https://app.example.com/welcome')
  app.load('page', 'https://app.example.com/auth/github', 'https://github.com/login')
  expect(app.address()?.returnUrl).toBe('https://app.example.com/welcome')
  const elsewhere = openTab()
  elsewhere.load('person', 'https://search.example.com/results')
  elsewhere.load('page', 'https://github.com/login')
  expect(elsewhere.address()?.returnUrl).toBe('https://github.com/')
})

it('keeps pages that open on their own, and never returns to a sign-out link', () => {
  const settings = openTab()
  settings.load('person', 'https://github.com/settings/two-factor/passkeys?tab=keys')
  expect(settings.address()?.openUrl).toBe(
    'https://github.com/settings/two-factor/passkeys?tab=keys'
  )
  const signedOut = openTab()
  signedOut.load('person', 'https://github.com/logout', 'https://github.com/login')
  expect(signedOut.address()).toEqual({
    openUrl: 'https://github.com/login',
    returnUrl: 'https://github.com/'
  })
})
