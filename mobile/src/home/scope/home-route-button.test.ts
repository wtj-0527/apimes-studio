// @vitest-environment happy-dom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'
import type { NetworkStatus } from '../../transport/connection/connection-route-status'
import { HomeComputerChromeProvider, HomeRouteButton } from './HomeComputerChrome'

const shown = vi.hoisted(() => ({ icon: '', label: '' }))

vi.mock('react-native', () => ({
  Platform: { OS: 'ios', select: (options: { ios?: unknown }) => options.ios },
  Pressable: 'button',
  ScrollView: 'div',
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: 'span',
  View: 'div'
}))
vi.mock('../../components/icons/app-icons', () => ({
  ArrowLeftRight: 'p2p',
  Cloud: 'cloud',
  RotateCw: 'connecting',
  Wifi: 'wifi',
  WifiOff: 'offline'
}))
vi.mock('../../components/nav-bar/NavBarButton', () => ({
  NavBarButton: (props: { icon: string; accessibilityLabel: string }) => {
    shown.icon = props.icon
    shown.label = props.accessibilityLabel
    return null
  }
}))
vi.mock('../../components/feedback/StatusDot', () => ({ StatusDot: () => null }))
vi.mock('../../host-descriptors/use-host-display', () => ({ useHostDisplay: () => ({}) }))
vi.mock('../../i18n/use-mobile-translation', () => ({
  useMobileTranslation: () => (_key: string, fallback: string) => fallback
}))
vi.mock('../../platform/haptics/haptics', () => ({ triggerSelection: () => {} }))
vi.mock('../../theme/mobile-theme', () => ({
  layout: {},
  pressedStyle: {},
  radii: {},
  spacing: {},
  type: {}
}))
vi.mock('../../theme/themed-styles', () => ({
  themedStyleSheet: () => ({}),
  useThemedStyles: () => ({})
}))
vi.mock('../../theme/use-mobile-color-scheme', () => ({ useMobileColors: () => ({}) }))
vi.mock('../MobileHomeNetwork', () => ({ useOpenHomeNetwork: () => () => {} }))

it('names the route in use for all computers and for one, following each change', () => {
  const root = createRoot(document.createElement('div'))
  const show = (studio: NetworkStatus, mini: NetworkStatus, hostId: string | null = null) => {
    act(() =>
      root.render(
        createElement(
          HomeComputerChromeProvider,
          {
            value: {
              hosts: ['studio', 'mini'].map((id) => ({
                id,
                name: id,
                endpoint: 'ws://192.168.1.10:6768',
                publicKeyB64: 'key',
                lastConnected: 1,
                credentialStatus: 'missing' as const,
                profile: null
              })),
              dotStates: {},
              routes: { studio, mini },
              needsYouByHost: {},
              scope: { hostId, loaded: true, pick: () => {} },
              onHostActions: () => {},
              toConnect: [],
              onConnect: () => {}
            }
          },
          createElement(HomeRouteButton)
        )
      )
    )
    return [shown.icon, shown.label]
  }
  expect(show('connecting', 'connecting')).toEqual(['connecting', 'Connection routes, Connecting'])
  expect(show('relay', 'relay')[0]).toBe('cloud')
  expect(shown.label).toMatch(/^Connection routes, .*Relay$/)
  expect(show('direct', 'relay')[0]).toBe('cloud')
  expect(show('direct', 'relay', 'studio')[0]).toBe('wifi')
  expect(show('offline', 'offline')).toEqual(['offline', 'Connection routes, Offline'])
  act(() => root.unmount())
})
