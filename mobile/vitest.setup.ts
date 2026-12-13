import { vi } from 'vitest'
// APIMes: shared code the phone imports runs in upstream mode, like the desktop's upstream suites
// (config/scripts/test-runtime/environment/vitest-apimes-upstream-mode.ts).
import { setApimesUpstreamTestMode } from '../src/shared/branding/apimes-fork-mode'

setApimesUpstreamTestMode(true)

// Native SVG's generated components import Flow-only native subpaths outside the RN host mocks.
vi.mock('react-native-svg', () => ({
  default: 'Svg',
  Svg: 'Svg',
  Circle: 'Circle',
  Defs: 'Defs',
  Ellipse: 'Ellipse',
  G: 'G',
  LinearGradient: 'LinearGradient',
  Path: 'Path',
  Rect: 'Rect',
  Stop: 'Stop'
}))

// The reserved-regions module is iOS-only native code; tests run as a platform without it.
vi.mock('./modules/apimes-reserved-regions/src', () => ({ ApimesReservedRegions: null }))

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
