import { expect, it, vi } from 'vitest'
import MobileAutomationsRoute from '../../app/h/[hostId]/automations'

vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({
    hostId: 'work laptop',
    new: '1',
    automation: ['auto-b', 'ignored'],
    server: 'ssh:build',
    run: 'run-3',
    runs: '1',
    extra: 'ignored'
  })
}))
vi.mock('../mobile-web-shell/MobileWebShellScreen', () => ({ MobileWebShellScreen: () => null }))
vi.mock('../mobile-web-shell/presentation/PageRouteUnavailableScreen', () => ({
  PageRouteUnavailableScreen: () => null
}))

it('preserves automation targets and server in the native shell route and its remount key', () => {
  const screen = MobileAutomationsRoute()
  expect(screen.props.route).toEqual({
    pathname: '/h/work%20laptop/automations',
    params: { new: '1', automation: 'auto-b', server: 'ssh:build', run: 'run-3', runs: '1' }
  })
  expect(screen.key).toContain('server=ssh%3Abuild')
})
