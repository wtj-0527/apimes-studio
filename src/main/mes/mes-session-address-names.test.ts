import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'

beforeEach(() => {
  setMesUpstreamTestMode(false)
  vi.resetModules()
})
afterEach(() => setMesUpstreamTestMode(true))

describe('APIMes Studio session addresses', () => {
  it('spells and reads addresses apimes_session_id: only', async () => {
    const { applyMesBrand } = await import('../../shared/branding/mes-brand')
    const prefix = await import('../../shared/agent-session/identity/orca-session-address-prefix')
    const address = await import('../../shared/agent-session/identity/orca-session-address')
    expect(prefix.SESSION_ADDRESS_PREFIX).toBe('apimes_session_id:')
    expect(applyMesBrand('mail orca_session_id:abc; creator_orca_session_id: x')).toBe(
      'mail apimes_session_id:abc; creator_orca_session_id: x'
    )
    const id = '3540ecf3-47c3-4876-b825-81bf5d6b3595'
    expect(address.parseOrcaSessionAddress(`apimes_session_id:${id}`)).toBe(id)
    expect(address.parseOrcaSessionAddress(`orca_session_id:${id}`)).toBeNull()
    const sql = await import('./mes-session-address-sql')
    expect(sql.SESSION_ADDRESS_FROM_HANDLE_SQL).toBe(
      "substr(from_handle, 1, 18) = 'apimes_session_id:'"
    )
    expect(prefix.sessionAddressBody('apimes_session_id:a')).toBe('a')
    expect(prefix.sessionAddressBody('orca_session_id:a')).toBeNull()
    expect(prefix.sessionAddressBody('term_a')).toBeNull()
  })

  it('names the server package, its launcher, transcript paths and skill packages APIMes Studio’s', async () => {
    const names = await import('../../shared/branding/mes-machine-names')
    expect(names.cliCommandName('orca-ide')).toBe('apimes')
    const source = await import('../orcad/updates/orcad-release-source')
    expect(source.orcadLinuxServerAssetName('x64')).toBe('apimes-studio-server-linux-x64.tar.gz')
    const transcript = await import('../native-chat/transcript-filesystem/ssh-transcript-path')
    const path = transcript.toSshTranscriptPath('c1', '/r/t.jsonl')
    expect(path).toBe('apimes-studio-ssh-transcript:c1:/r/t.jsonl')
    expect(transcript.parseSshTranscriptPath(path)).toEqual({
      connectionId: 'c1',
      remotePath: '/r/t.jsonl'
    })
    expect(transcript.parseSshTranscriptPath('orca-ssh-transcript:c1:/r/t.jsonl')).toBeNull()
    const skill = await import('../../shared/skills/packages/skill-package-manifest')
    expect(skill.skillPackageContentType()).toBe('application/vnd.apimes-studio.skill+tar+gzip')
    expect(skill.isSkillPackageContentType('application/vnd.orca.skill+tar+gzip')).toBe(false)
  })
})
