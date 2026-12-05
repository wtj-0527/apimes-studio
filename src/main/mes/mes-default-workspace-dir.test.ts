import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { setMesUpstreamTestMode } from '../../shared/branding/mes-fork-mode'
import { getDefaultWorkspaceDir } from '../../shared/orca-profiles/constants'
import { withMesDefaultWorkspaceDir } from './mes-default-workspace-dir'

const HOME = join('/', 'home', 'wtj')

beforeEach(() => setMesUpstreamTestMode(false))
afterEach(() => setMesUpstreamTestMode(true))

it('keeps new workspaces under ~/apimes-studio, never ~/orca', () => {
  expect(getDefaultWorkspaceDir(HOME)).toBe(join(HOME, 'apimes-studio', 'workspaces'))
})

it("moves Orca's untouched default to APIMes Studio's, and leaves a chosen folder alone", () => {
  expect(
    withMesDefaultWorkspaceDir({ workspaceDir: join(HOME, 'orca', 'workspaces') }, HOME)
  ).toEqual({
    workspaceDir: join(HOME, 'apimes-studio', 'workspaces')
  })
  const chosen = { workspaceDir: join(HOME, 'code') }
  expect(withMesDefaultWorkspaceDir(chosen, HOME)).toBe(chosen)
  setMesUpstreamTestMode(true)
  const upstream = { workspaceDir: join(HOME, 'orca', 'workspaces') }
  expect(withMesDefaultWorkspaceDir(upstream, HOME)).toBe(upstream)
})
