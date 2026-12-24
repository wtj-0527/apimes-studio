import { Bot, Folder, Search, Layers, Plus } from 'lucide-react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { ComputerNetwork } from '../../settings/runtime-environments/ComputerNetwork'
import { ComputerSwitcher } from './ComputerSwitcher'
import SidebarNav from './SidebarNav'

function example(mode: string, en = false) {
  const name =
    mode === 'long'
      ? 'Amber Workshop · Design and Photography · North Studio MacBook Pro'
      : en
        ? 'Amber Studio'
        : '琥珀工作室'
  const devices = [
    {
      id: 'amber',
      environmentId: 'amber',
      name,
      route: mode === 'networkRelay' ? ('relay' as const) : ('peer' as const)
    },
    { id: 'lake', environmentId: 'lake', name: en ? 'Lake Mini' : '湖畔小主机' }
  ]
  const compact = mode === 'rail'
  const panel = mode.startsWith('network')
  const menu = mode === 'menu' || mode === 'submenu'
  return defineFixture({
    width: panel ? 480 : compact ? 80 : menu ? 312 : 264,
    store: {
      settings: {
        ...getDefaultSettings('/tmp'),
        machineName: en ? 'Maple Air' : '枫叶笔记本',
        uiLanguage: en ? 'en' : 'zh'
      },
      runtimeEnvironmentCatalogHydrated: true,
      runtimeEnvironments: devices.map((d) => ({
        id: d.id,
        name: d.name,
        createdAt: 1,
        updatedAt: 1,
        lastUsedAt: null,
        runtimeId: null,
        endpoints: [
          { id: d.id, kind: 'websocket', label: 'Desktop', endpoint: `apimes-desktop:${d.id}` }
        ],
        preferredEndpointId: d.id
      })),
      visibleWorkspaceHostIds: mode === 'all' ? null : ['runtime:amber'],
      botsVisibleHostIds: mode === 'all' ? null : ['runtime:amber']
    },
    setup() {
      window.api.runtimeEnvironments.desktopRemote = async (cmd) => {
        if (cmd.action === 'measure') {
          if (mode === 'networkRunning') {
            return new Promise(() => {})
          }
          return {
            enabled: true,
            probe:
              mode === 'networkUnavailable' && cmd.route === 'peer'
                ? 'failed'
                : cmd.route === 'peer'
                  ? { mbps: 58.24, ms: 12 }
                  : { mbps: 6.18, ms: 64 }
          }
        }
        return { enabled: true, devices }
      }
    },
    render: () =>
      panel ? (
        <ComputerNetwork
          devices={[
            ...devices,
            {
              id: 'rose',
              environmentId: 'rose',
              name: en ? 'Rose Tower' : '蔷薇台式机',
              route: 'direct'
            },
            {
              id: 'pine',
              environmentId: 'pine',
              name: en ? 'Pine Pro' : '青松工作站',
              route: 'relay'
            }
          ]}
          onClose={() => {}}
        />
      ) : compact ? (
        <div className="flex flex-col items-center gap-3 bg-worktree-sidebar py-2">
          <ComputerSwitcher compact />
          <Search size={16} />
          <Layers size={16} />
          <Bot size={16} />
          <Folder size={16} />
        </div>
      ) : (
        <div className="bg-worktree-sidebar pb-4 text-worktree-sidebar-foreground">
          <SidebarNav />
          {[
            ['Bots', 'Atlas'],
            [en ? 'Projects' : '项目', 'Orchard']
          ].map(([title, item], i) => {
            const Icon = i ? Folder : Bot
            return (
              <div key={item} className="px-4 pt-4 text-sm">
                <div className="mb-2 flex items-center justify-between text-xs font-medium text-muted-foreground">
                  {title}
                  <Plus size={14} />
                </div>
                <div className="flex items-center gap-2">
                  <Icon size={16} />
                  {item}
                </div>
              </div>
            )
          })}
        </div>
      ),
    async interact(frame) {
      const wait = () => new Promise((resolve) => setTimeout(resolve, 150))
      await wait()
      if (menu) {
        frame
          .querySelector('button')
          ?.dispatchEvent(
            new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
          )
        await wait()
        if (mode === 'submenu') {
          document
            .querySelector('[role=menuitem][aria-haspopup=menu]')
            ?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
        }
      }
      if (panel && mode !== 'network') {
        const peer = document.querySelector<HTMLButtonElement>('[role=dialog] button')
        for (let i = 0; i < 5; i++) {
          peer?.click()
        }
        await wait()
        if (mode !== 'networkReady') {
          const buttons = document.querySelectorAll<HTMLButtonElement>('[role=dialog] button')
          buttons[1]?.click()
          await wait()
          buttons[2]?.click()
        }
      }
      await wait()
    }
  })
}
export const collapsed = example('button')
export const all = example('all')
export const networkRelay = example('networkRelay')
export const menu = example('menu')
export const english = example('menu', true)
export const submenu = example('submenu')
export const rail = example('rail')
export const long = example('long')
export const network = example('network')
export const networkReady = example('networkReady')
export const networkRunning = example('networkRunning')
export const networkResults = example('networkResults')
export const networkEnglish = example('networkResults', true)
export const networkUnavailable = example('networkUnavailable')
