import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  deriveBrowserRoutePartition,
  isBrowserRoutePartition
} from '../../main/browser/routing/partitions/browser-route-identity'
import { getOrcaProfileBrowserDefaultPartition } from '../orca-profiles/orca-profiles'
import { unadmittedBrowserPartition } from '../browser/profiles/browser-profile-scope'
import { setApimesUpstreamTestMode } from './apimes-fork-mode'
import { orcaPartitionName } from './apimes-machine-names'

beforeEach(() => setApimesUpstreamTestMode(false))
afterEach(() => setApimesUpstreamTestMode(true))

it("names the browser's partitions (folders under Partitions/) after APIMes Studio", () => {
  expect(orcaPartitionName('orca-browser')).toBe('persist:apimes-studio-browser')
  expect(unadmittedBrowserPartition('p1')).toBe('persist:apimes-studio-browser-unminted-p1')
  expect(getOrcaProfileBrowserDefaultPartition('team')).toMatch(
    /^persist:apimes-studio-profile-team-[^:]+-browser-default$/
  )
})

it('admits the routed partitions it derives, and no longer an Orca-named one', () => {
  const { partition } = deriveBrowserRoutePartition({
    orcaProfileId: 'local',
    browserProfileId: 'default',
    authorityConnectionIdentity: 'ssh:host',
    executionHostIdentity: 'host'
  })
  expect(partition).toMatch(/^persist:apimes-studio-browser-v1-[a-f0-9]{64}$/)
  expect(isBrowserRoutePartition(partition)).toBe(true)
  expect(isBrowserRoutePartition(partition.replace('apimes-studio', 'orca'))).toBe(false)
})
