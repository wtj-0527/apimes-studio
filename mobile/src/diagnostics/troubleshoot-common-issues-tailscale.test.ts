import { describe, expect, it } from 'vitest'
import { troubleshootCommonIssues } from './troubleshoot-common-issues'

const t = (_key: string, fallback: string) => fallback

describe('Tailscale troubleshooting', () => {
  it('appears only for hosts paired by a Tailscale address', () => {
    const ids = (endpoints: string[]) => troubleshootCommonIssues(t, endpoints).map((s) => s.id)
    expect(ids(['ws://192.168.1.20:6768'])).not.toContain('tailscale')
    expect(ids([])).not.toContain('tailscale')
    expect(ids(['ws://100.79.108.34:6768'])).toContain('tailscale')
    expect(ids(['ws://192.168.1.20:6768', 'wss://studio.tail1234.ts.net'])).toContain('tailscale')
  })
})
