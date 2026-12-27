import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setApimesUpstreamTestMode } from '../../branding/apimes-fork-mode'
import { computerPairingCode, parsePairingCode } from './pairing'
import { classifyRemotePairingHostname, parseHostAccessLink } from './remote-pairing-address'

describe('classifyRemotePairingHostname', () => {
  it('treats only IPv6 literals in fc00::/7 and fe80::/10 as LAN, never DNS names', () => {
    expect(classifyRemotePairingHostname('[fd12:3456::1]')).toBe('lan')
    expect(classifyRemotePairingHostname('fe80::1')).toBe('lan')
    expect(classifyRemotePairingHostname('fdab.example.com')).toBe('public')
    expect(classifyRemotePairingHostname('fe80.example.org')).toBe('public')
    expect(classifyRemotePairingHostname('fcab.dev')).toBe('public')
  })

  it('treats a 127. host as loopback only when it is an IPv4 address, never a DNS name', () => {
    expect(classifyRemotePairingHostname('127.example.com')).toBe('public')
    expect(classifyRemotePairingHostname('127.0x1')).toBe('loopback')
  })

  it('treats a host as a private IPv4 address only when every label is a number, never a DNS name', () => {
    expect(classifyRemotePairingHostname('10.0.0.1e0')).toBe('public')
    expect(classifyRemotePairingHostname('10.0.0.1')).toBe('lan')
  })
})

describe('parseHostAccessLink in APIMes', () => {
  const code = Buffer.from(
    JSON.stringify({
      v: 2,
      endpoint: 'ws://192.168.1.9:7331',
      deviceToken: 'sample-token',
      publicKeyB64: Buffer.alloc(32, 1).toString('base64'),
      scope: 'runtime'
    })
  ).toString('base64url')
  const link = `apimes-studio://pair?code=${code}`
  const wrapped = link.replace(/(.{40})/g, '$1\n  ')
  const computerCode = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE'

  beforeEach(() => setApimesUpstreamTestMode(false))
  afterEach(() => setApimesUpstreamTestMode(true))

  it.each([
    link,
    code,
    `“${link}”`,
    `Open ${link} on the other computer.`,
    `${wrapped}\nThen open Settings`,
    `http://192.168.1.9:7331/web-index.html#pairing=${encodeURIComponent(link)}`
  ])('reads the access link this app makes from %s', (text) => {
    expect(parseHostAccessLink(text)).toMatchObject({
      ok: true,
      value: { displayEndpoint: '192.168.1.9:7331' }
    })
    expect(parsePairingCode(text)?.deviceToken).toBe('sample-token')
  })

  it.each([
    computerCode,
    ` ${computerCode.slice(0, 20)}\n ${computerCode.slice(20)} `,
    `配对码：${computerCode}，10 分钟内有效`,
    `Your code is ${computerCode}.\nThanks`
  ])('tells a computer pairing code from a link in %s', (text) => {
    expect(computerPairingCode(text)).toBe(computerCode)
    expect(parseHostAccessLink(text)).toMatchObject({ ok: false, kind: 'computer-code' })
  })

  it('reports a cut-off link and a phone code as such', () => {
    expect(parseHostAccessLink(link.slice(0, 80))).toMatchObject({ kind: 'incomplete-code' })
    expect(parseHostAccessLink('APM-AB12-CD34')).toMatchObject({ kind: 'mobile-only' })
    expect(computerPairingCode(link)).toBeNull()
  })
})
