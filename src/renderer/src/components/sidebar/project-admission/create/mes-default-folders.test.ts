import { afterEach, beforeEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../../../../../shared/branding/mes-fork-mode'
import { getDefaultWorkspaceDir } from '../../../../../../shared/orca-profiles/constants'
import { getDefaultCloneParent } from './clone-defaults'
import { getDefaultCreateProjectParent } from './create-project-defaults'

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

it('offers ~/apimes-studio for clones and new projects, never ~/orca', () => {
  expect(getDefaultCloneParent(getDefaultWorkspaceDir('/home/wtj'))).toBe('/home/wtj/apimes-studio')
  expect(getDefaultCreateProjectParent('/home/wtj')).toBe('/home/wtj/apimes-studio/projects')
})
