import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'

beforeEach(() => {
  setMesUpstreamTestMode(false)
  vi.resetModules()
})
afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio session addresses', () => {
  it('shows apimes_session_id: and stores orca_session_id:', async () => {
    const { applyMesBrand } = await import('../../shared/branding/mes-brand')
    const prefix = await import('../../shared/agent-session/identity/orca-session-address-prefix')
    expect(applyMesBrand('mail orca_session_id:abc; creator_orca_session_id: x')).toBe(
      'mail apimes_session_id:abc; creator_orca_session_id: x'
    )
    expect(prefix.withShownSessionAddresses('ORCA_SESSION_ID:a (orca_session_id:a)')).toBe(
      'APIMES_SESSION_ID:a (apimes_session_id:a)'
    )
    expect(prefix.withStoredSessionAddresses('--to apimes_session_id:a')).toBe(
      '--to orca_session_id:a'
    )
    expect(prefix.sessionAddressBody('apimes_session_id:a')).toBe('a')
    expect(prefix.sessionAddressBody('orca_session_id:a')).toBe('a')
    expect(prefix.sessionAddressBody('term_a')).toBeNull()
  })

  it('respells RPC params on the way in and leaves others untouched', async () => {
    const { withStoredSessionAddressRequest } = await import('./mes-session-address-input')
    const untouched = { id: '1', method: 'x', params: { to: 'term_a', n: 1 } }
    expect(withStoredSessionAddressRequest(untouched)).toBe(untouched)
    expect(
      withStoredSessionAddressRequest({
        id: '1',
        method: 'orchestration.send',
        params: { to: 'apimes_session_id:s1', cc: ['apimes_session_id:s2'], body: 'hi' }
      }).params
    ).toEqual({ to: 'orca_session_id:s1', cc: ['orca_session_id:s2'], body: 'hi' })
  })

  it('names the server package, its launcher, transcript paths and skill uploads APIMes Studio’s', async () => {
    const names = await import('../../shared/branding/mes-machine-names')
    expect(names.serverLauncherNames()).toEqual(['apimes', 'orca-ide'])
    const source = await import('../orcad/updates/orcad-release-source')
    expect(source.orcadLinuxServerAssetName('x64')).toBe('apimes-studio-server-linux-x64.tar.gz')
    const transcript = await import('../native-chat/transcript-filesystem/ssh-transcript-path')
    const path = transcript.toSshTranscriptPath('c1', '/r/t.jsonl')
    expect(path).toBe('apimes-studio-ssh-transcript:c1:/r/t.jsonl')
    expect(transcript.parseSshTranscriptPath('orca-ssh-transcript:c1:/r/t.jsonl')).toEqual({
      connectionId: 'c1',
      remotePath: '/r/t.jsonl'
    })
    const skill = await import('../../shared/skills/packages/skill-package-manifest')
    expect(skill.skillPackageUploadContentType()).toBe(
      'application/vnd.apimes-studio.skill+tar+gzip'
    )
  })
})
