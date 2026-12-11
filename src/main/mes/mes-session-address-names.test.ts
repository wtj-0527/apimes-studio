import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'

beforeEach(() => {
  setMesUpstreamTestMode(false)
  vi.resetModules()
})
afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio session addresses', () => {
  it('spells addresses apimes_session_id: and still reads orca_session_id:', async () => {
    const { applyMesBrand } = await import('../../shared/branding/mes-brand')
    const prefix = await import('../../shared/agent-session/identity/orca-session-address-prefix')
    const address = await import('../../shared/agent-session/identity/orca-session-address')
    expect(prefix.SESSION_ADDRESS_PREFIX).toBe('apimes_session_id:')
    expect(applyMesBrand('mail orca_session_id:abc; creator_orca_session_id: x')).toBe(
      'mail apimes_session_id:abc; creator_orca_session_id: x'
    )
    expect(prefix.withCurrentSessionAddresses('--to orca_session_id:a')).toBe(
      '--to apimes_session_id:a'
    )
    const id = '3540ecf3-47c3-4876-b825-81bf5d6b3595'
    expect(address.parseOrcaSessionAddress(`orca_session_id:${id}`)).toBe(id)
    expect(address.parseOrcaSessionAddress(`apimes_session_id:${id}`)).toBe(id)
    const sql = await import('./mes-session-address-sql')
    expect(sql.SESSION_ADDRESS_FROM_HANDLE_SQL).toBe(
      "substr(from_handle, 1, 18) = 'apimes_session_id:'"
    )
    expect(prefix.sessionAddressBody('apimes_session_id:a')).toBe('a')
    expect(prefix.sessionAddressBody('orca_session_id:a')).toBe('a')
    expect(prefix.sessionAddressBody('term_a')).toBeNull()
  })

  it('respells RPC params on the way in and leaves others untouched', async () => {
    const { withCurrentSessionAddressRequest } = await import('./mes-session-address-input')
    const untouched = { id: '1', method: 'x', params: { to: 'term_a', n: 1 } }
    expect(withCurrentSessionAddressRequest(untouched)).toBe(untouched)
    expect(
      withCurrentSessionAddressRequest({
        id: '1',
        method: 'orchestration.send',
        params: { to: 'orca_session_id:s1', cc: ['orca_session_id:s2'], body: 'hi' }
      }).params
    ).toEqual({ to: 'apimes_session_id:s1', cc: ['apimes_session_id:s2'], body: 'hi' })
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
