import { Bot, Folder, Plus } from 'lucide-react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../../shared/orca-profiles/constants'
import { ComputerNetwork } from '../../settings/runtime-environments/ComputerNetwork'
import { AppRail } from '../../app-rail/AppRail'
import SidebarHeader from './SidebarHeader'
import SidebarNav, { ScopedComputerSwitcher } from './SidebarNav'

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
  const compact = mode.startsWith('rail')
  const panel = mode.startsWith('network')
  const menu = mode === 'menu' || mode === 'submenu' || mode === 'incoming'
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
      visibleWorkspaceHostIds: mode === 'all' || mode === 'railAll' ? null : ['runtime:amber'],
      botsVisibleHostIds: mode === 'all' || mode === 'railAll' ? null : ['runtime:amber']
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
        return {
          enabled: true,
          devices:
            mode === 'incoming'
              ? [{ id: 'controller', name: 'Studio Air', online: true }]
              : devices,
          preferences: { direct: true, peer: true, relay: true }
        }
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
        <div className="flex h-[420px] bg-worktree-sidebar">
          <AppRail listVisible={false} />
        </div>
      ) : mode === 'project' ? (
        <div className="bg-worktree-sidebar pb-4 text-worktree-sidebar-foreground">
          <ScopedComputerSwitcher />
          <SidebarHeader
            projectScoped
            windowScoped
            flushTop
            onWorkspaceBoardMenuOpenChange={() => {}}
          />
        </div>
      ) : (
        <div className="bg-worktree-sidebar pb-4 text-worktree-sidebar-foreground">
          <SidebarNav
            searchAccessory={
              mode === 'bots' ? (
                <SidebarHeader activityOnly onWorkspaceBoardMenuOpenChange={() => {}} />
              ) : null
            }
          />
          {[
            ['Bots', 'Atlas'],
            [en ? 'Projects' : '项目', 'Orchard']
          ]
            .slice(0, mode === 'bots' ? 1 : 2)
            .map(([title, item], i) => {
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
export const project = example('project')
export const bots = example('bots')
export const collapsed = example('button')
export const all = example('all')
export const networkRelay = example('networkRelay')
export const menu = example('menu')
export const incoming = example('incoming')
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

export const railAll = example('railAll')
