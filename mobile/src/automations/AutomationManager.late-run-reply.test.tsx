import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeRpcClient } from '../mobile-web-shell/test-support/bridge-host-test-fakes'
import type { MobileAutomation, MobileAutomationRun } from './automation-reply-schema'
import { MobileHomeAutomationsTab } from '../home/tabs/MobileHomeAutomationsTab'
import { AutomationRunNowBar } from './AutomationDetail'
import { MobileStateView } from '../components/feedback/MobileStateView'
import type { AutomationsPageOptions } from './use-open-mobile-automations'
import { AutomationManager } from './AutomationManager'

const backHandlers = new Set<() => boolean>()
function systemBack() {
  return [...backHandlers].toReversed().some((handler) => handler())
}

const pendingTimings: ((finished: boolean) => void)[] = []
let deferCloseTimings = false

vi.mock('react-native', () => {
  const React = require('react')
  const Pressable = ({ children, ...props }: { children?: unknown; [key: string]: unknown }) =>
    React.createElement(
      'Pressable',
      props,
      typeof children === 'function' ? children({ pressed: false }) : children
    )
  return {
    AccessibilityInfo: {
      isReduceMotionEnabled: () => Promise.resolve(false),
      addEventListener: () => ({ remove: () => {} })
    },
    Animated: { ScrollView: 'ScrollView' },
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        backHandlers.add(handler)
        return { remove: () => backHandlers.delete(handler) }
      }
    },
    ActivityIndicator: 'ActivityIndicator',
    AppState: { currentState: 'active', addEventListener: () => ({ remove: () => {} }) },
    Keyboard: { addListener: () => ({ remove: () => {} }) },
    Platform: { OS: 'ios', select: (o: Record<string, unknown>) => o.ios },
    Pressable,
    ScrollView: 'ScrollView',
    StyleSheet: {
      create: (styles: unknown) => styles,
      hairlineWidth: 1,
      absoluteFill: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 }
    },
    Text: 'Text',
    TextInput: 'TextInput',
    View: 'View'
  }
})

vi.mock('react-native-gesture-handler', () => ({
  Gesture: { Pan: () => ({}) },
  GestureDetector: ({ children }: { children?: ReactNode }) => children,
  ScrollView: 'ScrollView'
}))

vi.mock('react-native-reanimated', () => ({
  FadeIn: { duration: () => undefined },
  default: { View: 'AnimatedView' },
  Easing: { bezier: () => (t: number) => t },
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ value }),
  withTiming: (value: number, _config?: unknown, callback?: (finished: boolean) => void) => {
    if (callback) {
      if (deferCloseTimings) {
        pendingTimings.push(callback)
      } else {
        callback(true)
      }
    }
    return value
  }
}))

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 })
}))

vi.mock('expo-router', () => ({ useFocusEffect: () => {}, useRouter: () => ({}) }))
vi.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 0,
  getItemAsync: () => Promise.resolve(null),
  setItemAsync: () => Promise.resolve(),
  deleteItemAsync: () => Promise.resolve()
}))
vi.mock(
  '../components/icons/app-icons',
  () => new Proxy({}, { get: (_, name) => String(name), has: () => true })
)

let homeClient: ReturnType<typeof createFakeRpcClient>
vi.mock('../transport/connection/host-client-hooks', () => ({
  useHostClient: () => ({ client: homeClient })
}))
vi.mock('../home/scope/HomeComputerChrome', () => ({ useHomeScopeHostId: () => null }))
vi.mock('../home/tabs/MobileHomeTabHeader', () => ({
  MobileHomeTabHeader: () => null,
  MobileHomeTabTitle: () => null,
  useMobileHomeTabTitle: () => ({})
}))
vi.mock('../layout/responsive-layout', () => ({
  useResponsiveLayout: () => ({ isWideLayout: false })
}))
vi.mock('./AutomationEditorSheet', () => ({ AutomationEditorSheet: () => null }))

function makeAutomation(id: string, name: string): MobileAutomation {
  return {
    id,
    name,
    prompt: `Run ${name}`,
    agentId: 'claude',
    projectId: 'proj-1',
    workspaceMode: 'new_per_run',
    workspaceId: null,
    enabled: true,
    timezone: 'UTC',
    rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    dtstart: 1_700_000_000_000,
    nextRunAt: 1_700_000_000_000,
    baseBranch: null,
    reuseSession: false,
    precheck: null,
    missedRunGraceMinutes: 30
  }
}

function makeRun(id: string, automationId: string, title: string): MobileAutomationRun {
  return {
    id,
    automationId,
    title,
    status: 'completed',
    trigger: 'manual',
    scheduledFor: 1_700_000_000_000,
    createdAt: 1_700_000_000_000,
    startedAt: 1_700_000_001_000,
    dispatchedAt: 1_700_000_001_000,
    workspaceId: null,
    terminalPaneKey: null,
    terminalPtyId: null,
    error: null,
    outputSnapshot: {
      content: `Output of ${title}`,
      capturedAt: 1_700_000_002_000,
      truncated: false
    },
    precheckResult: null,
    usage: null
  }
}

const ROOTED = { leave: () => {}, openRuns: () => {} }
const AUTO_A = makeAutomation('auto-a', 'Alpha')
const AUTO_B = makeAutomation('auto-b', 'Beta')
const RUN_A = makeRun('run-a-1', 'auto-a', 'Alpha run 1')
const RUN_A_NEW = makeRun('run-a-new', 'auto-a', 'Alpha manual run')
const RUN_B = makeRun('run-b-1', 'auto-b', 'Beta run 1')

function reply(id: string, result: unknown) {
  return { id, ok: true as const, result, _meta: { runtimeId: 'runtime-1' } }
}

async function flushMicrotasks() {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
}

describe('Automation navigation', () => {
  let renderer: ReactTestRenderer | null = null
  let queryClient: QueryClient | null = null

  afterEach(() => {
    deferCloseTimings = false
    pendingTimings.length = 0
    if (renderer) {
      act(() => renderer!.unmount())
      renderer = null
    }
    queryClient?.clear()
    queryClient = null
  })

  async function mountManager(
    options: {
      startOnAutomation?: string
      startOnRun?: string
      rooted?: { leave: () => void; openRuns: (automationId: string) => void }
      home?: (hostId: string, options: AutomationsPageOptions) => void
    } = {}
  ) {
    const { home, ...target } = options
    let automations = [AUTO_A, AUTO_B]
    const client = createFakeRpcClient({ getLastConnectedAt: () => 1, getGeneration: () => 1 })
    const runsScopes: (string | undefined)[] = []
    let pendingRunNow: { resolve: (run: MobileAutomationRun) => void } | null = null

    const originalSend = client.sendRequest
    client.sendRequest = (method, params, options) => {
      if (method === 'automation.list') {
        return Promise.resolve(
          reply('list', {
            automations,
            items: [
              { automationId: 'auto-a', selector: { kind: 'self' }, usageSummary: null },
              { automationId: 'auto-b', selector: { kind: 'self' }, usageSummary: null }
            ]
          })
        )
      }
      if (method === 'status.get') {
        return Promise.resolve(reply('status', { capabilities: [] }))
      }
      if (method === 'automation.runs') {
        const record = typeof params === 'object' && params !== null ? params : {}
        const runId =
          'runId' in record && typeof record.runId === 'string' ? record.runId : undefined
        const automationId =
          'automationId' in record && typeof record.automationId === 'string'
            ? record.automationId
            : undefined
        if (runId) {
          const run = [RUN_A, RUN_A_NEW, RUN_B].find((entry) => entry.id === runId)
          return Promise.resolve(reply('run', { run }))
        }
        runsScopes.push(automationId)
        const runs =
          automationId === 'auto-a' ? [RUN_A] : automationId === 'auto-b' ? [RUN_B] : [RUN_A, RUN_B]
        return Promise.resolve(reply('runs', { runs, nextCursor: null }))
      }
      if (method === 'automation.runNow') {
        return new Promise((resolve) => {
          pendingRunNow = {
            resolve: (run) => resolve(reply('runNow', { run }))
          }
        })
      }
      return originalSend(method, params, options)
    }

    homeClient = client
    queryClient = new QueryClient({
      defaultOptions: { queries: { networkMode: 'always', retry: false } }
    })

    await act(async () => {
      renderer = create(
        createElement(
          QueryClientProvider,
          { client: queryClient! },
          home
            ? createElement(MobileHomeAutomationsTab, {
                active: true,
                screenFocused: true,
                hosts: [
                  {
                    id: 'host-1',
                    name: 'Desktop',
                    endpoint: '',
                    deviceToken: '',
                    publicKeyB64: '',
                    lastConnected: 1
                  }
                ],
                hostStates: { 'host-1': 'connected' },
                hostCatalogLoaded: true,
                bottomInset: 0,
                onOpenAutomations: home
              })
            : createElement(AutomationManager, {
                ...target,
                client,
                hostId: 'host-1',
                renderHeader: (tabs, bar) =>
                  createElement(
                    'Header',
                    { testID: 'automation-header', pageTitle: bar.page?.title ?? null },
                    bar.page
                      ? createElement('Pressable', {
                          testID: `back:${bar.page.title}`,
                          onPress: bar.page.onBack
                        })
                      : tabs
                  )
              })
        )
      )
    })
    await act(async () => {
      await flushMicrotasks()
    })

    const pressByLabel = async (label: string) => {
      const target = renderer!.root.findAll(
        (node) =>
          typeof node.props.onPress === 'function' &&
          (node.props.accessibilityLabel === label ||
            node.props.testID === label ||
            (typeof node.props.accessibilityLabel === 'string' &&
              node.props.accessibilityLabel.startsWith(`${label},`)))
      )
      expect(target.length, `expected pressable for "${label}"`).toBeGreaterThan(0)
      await act(async () => {
        target.at(-1)!.props.onPress()
      })
      await act(async () => {
        await flushMicrotasks()
      })
    }

    const pressButtonWithText = async (label: string) => {
      const pressables = renderer!.root.findAll(
        (node) =>
          typeof node.props.onPress === 'function' &&
          node.findAll((child) => child.children.includes(label)).length > 0
      )
      expect(pressables.length, `expected pressable containing "${label}"`).toBeGreaterThan(0)
      await act(async () => {
        pressables.at(-1)!.props.onPress()
      })
      await act(async () => {
        await flushMicrotasks()
      })
    }

    const visiblePageTitles = () =>
      renderer!.root
        .findAll((node) => node.props.testID === 'automation-header')
        .flatMap((node) => (node.props.pageTitle ? [String(node.props.pageTitle)] : []))

    return {
      async removeAlpha() {
        automations = [AUTO_B]
        await act(async () => {
          await queryClient!.refetchQueries({
            predicate: (query) => query.queryKey.includes('automation.list')
          })
          await flushMicrotasks()
        })
      },
      runsScopes,
      getPendingRunNow: () => pendingRunNow,
      pressByLabel,
      pressButtonWithText,
      visiblePageTitles
    }
  }

  it('routes Home selections to the chosen automation, run and full history', async () => {
    const targets: [string, AutomationsPageOptions][] = []
    const h = await mountManager({ home: (host, options) => targets.push([host, options]) })
    await h.pressByLabel('Beta')
    await h.pressByLabel('Alpha run 1')
    await h.pressButtonWithText('All runs')
    expect(targets).toEqual([
      ['host-1', { automation: 'auto-b' }],
      ['host-1', { automation: 'auto-a', run: 'run-a-1' }],
      ['host-1', { runs: true }]
    ])
  })

  it('keeps an opened automation and its history after removal, with writes disabled', async () => {
    const h = await mountManager({ startOnAutomation: 'auto-a', rooted: ROOTED })
    expect(h.visiblePageTitles()).toEqual(['Alpha'])
    expect(systemBack()).toBe(false)
    h.runsScopes.length = 0
    await h.removeAlpha()
    expect(h.visiblePageTitles()).toEqual(['Alpha'])
    expect(renderer!.root.findByType(AutomationRunNowBar).props.disabled).toBe(true)
    await h.pressByLabel('Alpha run 1')
    expect(h.visiblePageTitles()).toContain('Alpha run 1')
    await act(async () => {
      expect(systemBack()).toBe(true)
      await flushMicrotasks()
    })
    expect(h.visiblePageTitles()).toEqual(['Alpha'])
    expect(h.runsScopes).not.toContain('auto-a')
    expect(systemBack()).toBe(false)
  })

  it('settles a missing target without opening the automation list', async () => {
    const h = await mountManager({ startOnAutomation: 'gone', rooted: ROOTED })
    expect(h.visiblePageTitles()).toEqual([])
    expect(renderer!.root.findByType(MobileStateView).props.title).toBe(
      'This automation no longer exists'
    )
    expect(systemBack()).toBe(false)
  })

  it('leaves system Back to the route for a directly opened run', async () => {
    const h = await mountManager({
      startOnAutomation: 'auto-b',
      startOnRun: 'run-b-1',
      rooted: ROOTED
    })
    expect(h.visiblePageTitles()).toEqual(['Beta run 1'])
    expect(systemBack()).toBe(false)
  })

  it('does not strand openedRun or pollute subsequent automation/Runs history when Run now replies after backing out', async () => {
    const harness = await mountManager()

    // Open Alpha and start Run now.
    await harness.pressByLabel('Alpha')
    expect(harness.visiblePageTitles()).toContain('Alpha')
    await harness.pressButtonWithText('Run now')
    expect(harness.getPendingRunNow()).not.toBeNull()

    // Back out to the list before Run now replies.
    await harness.pressByLabel('back:Alpha')
    expect(harness.visiblePageTitles()).toEqual([])

    // Late Run now reply lands while user is on the list.
    harness.runsScopes.length = 0
    await act(async () => {
      harness.getPendingRunNow()!.resolve(RUN_A_NEW)
      await flushMicrotasks()
    })

    // User stays on the list and no hidden Alpha run scope is fetched.
    expect(harness.visiblePageTitles()).toEqual([])
    expect(harness.runsScopes).not.toContain('auto-a')

    // Switching to Runs tab loads global runs (undefined scope), not Alpha's scope.
    harness.runsScopes.length = 0
    await harness.pressButtonWithText('Runs')
    expect(harness.runsScopes).toContain(undefined)
    expect(harness.runsScopes).not.toContain('auto-a')

    // Returning to Automations and opening Beta loads Beta's runs, not Alpha's.
    await harness.pressButtonWithText('Automations')
    harness.runsScopes.length = 0
    await harness.pressByLabel('Beta')
    expect(harness.visiblePageTitles()).toContain('Beta')
    expect(harness.runsScopes).toContain('auto-b')
    expect(harness.runsScopes).not.toContain('auto-a')
  })

  it('does not open Alpha run over Beta when user switches automations before Run now replies', async () => {
    const harness = await mountManager()

    await harness.pressByLabel('Alpha')
    await harness.pressButtonWithText('Run now')
    await harness.pressByLabel('back:Alpha')
    await harness.pressByLabel('Beta')
    expect(harness.visiblePageTitles()).toEqual(['Beta'])

    harness.runsScopes.length = 0
    await act(async () => {
      harness.getPendingRunNow()!.resolve(RUN_A_NEW)
      await flushMicrotasks()
    })

    expect(harness.visiblePageTitles()).toEqual(['Beta'])
    expect(harness.runsScopes).not.toContain('auto-a')
  })

  it('ignores a late Run now reply that arrives while Back is still sliding closed', async () => {
    const harness = await mountManager()

    await harness.pressByLabel('Alpha')
    await harness.pressButtonWithText('Run now')

    deferCloseTimings = true
    await harness.pressByLabel('back:Alpha')
    expect(pendingTimings.length).toBe(1)

    // Reply arrives mid-slide before closeThen callback fires.
    await act(async () => {
      harness.getPendingRunNow()!.resolve(RUN_A_NEW)
      await flushMicrotasks()
    })
    expect(harness.visiblePageTitles()).toEqual(['Alpha'])

    // Finish the close slide.
    deferCloseTimings = false
    await act(async () => {
      pendingTimings.shift()?.(true)
      await flushMicrotasks()
    })

    expect(harness.visiblePageTitles()).toEqual([])

    harness.runsScopes.length = 0
    await harness.pressByLabel('Beta')
    expect(harness.visiblePageTitles()).toEqual(['Beta'])
    expect(harness.runsScopes).toContain('auto-b')
    expect(harness.runsScopes).not.toContain('auto-a')
  })

  it('filters the Automations list as you type and keeps the query across tabs', async () => {
    const harness = await mountManager()
    const type = async (text: string) => {
      const field = renderer!.root.findAll(
        (node) =>
          node.props.placeholder === 'Search automations' &&
          typeof node.props.onChangeText === 'function'
      )[0]!
      await act(async () => field.props.onChangeText(text))
    }
    const rowLabels = () =>
      renderer!.root
        .findAll(
          (node) =>
            typeof node.props.onPress === 'function' &&
            /^(Alpha|Beta), /.test(String(node.props.accessibilityLabel))
        )
        .map((node) => String(node.props.accessibilityLabel))
    const shown = () => [...new Set(rowLabels().map((label) => label.split(',')[0]))]

    await type('beta')
    expect(shown()).toEqual(['Beta'])
    // A prompt-only match shows that part of the prompt under the name.
    await type('run alpha')
    expect([...new Set(rowLabels())]).toEqual(['Alpha, Run Alpha'])

    await type('zzz')
    expect(shown()).toEqual([])
    await harness.pressButtonWithText('Clear search')
    expect(shown()).toEqual(['Alpha', 'Beta'])

    await type('beta')
    await harness.pressButtonWithText('Runs')
    await harness.pressButtonWithText('Automations')
    expect(shown()).toEqual(['Beta'])
  })

  it('still opens the new run page when the user stays on the same automation detail', async () => {
    const harness = await mountManager()

    await harness.pressByLabel('Alpha')
    await harness.pressButtonWithText('Run now')
    await act(async () => {
      harness.getPendingRunNow()!.resolve(RUN_A_NEW)
      await flushMicrotasks()
    })

    expect(harness.visiblePageTitles()).toContain(RUN_A_NEW.title)
  })
})
