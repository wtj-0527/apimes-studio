import type { OtherComputer, RemovedComputer } from '#shared/apimes/desktop-remote'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { Toaster } from '@/components/ui/sonner'
import { computerFixtureOptions } from './computer-test-fixtures'
import { ComputerConnectedNotice } from './ComputerConnectedNotice'
import { OtherComputerRows, OtherComputers } from './other-computers'
import { RuntimeShareComputerSection } from './pairing/runtime-share-computer-section'
import { SignInAgainDialog } from './sign-in-again'
import { RuntimeServersPageProvider } from './runtime-servers-page-context'
import type { ConnectingComputer } from './use-other-computers'

type Language = 'zh' | 'en'
const LONG = 'Design and Photography Studio — Main Editing Workstation • Production Team'

const others = (language: Language): OtherComputer[] => [
  { id: 'air', name: 'MacBook Air', platform: 'darwin', online: true },
  { id: 'long', name: LONG, platform: 'win32', online: true, replaces: { name: 'Studio Mini' } },
  {
    id: 'old',
    name: language === 'zh' ? '湖畔小主机' : 'Lake Mini',
    platform: 'linux',
    online: true,
    outdated: true
  },
  { id: 'mini', name: 'Office Mini', platform: 'darwin', online: true, saved: true },
  { id: 'off', name: '', platform: 'darwin', online: false }
]
const removed = (language: Language): RemovedComputer[] => [
  { id: 'gone', name: language === 'zh' ? '枫叶笔记本' : 'Maple Notebook' },
  { id: 'maybe', name: LONG, unsure: true }
]

function page(language: Language, width: number, trial = false, signInAgain = false) {
  const options = computerFixtureOptions(language, 1, 5, width, trial)
  return defineFixture({
    ...options,
    setup() {
      options.setup?.()
      const answer = window.api.runtimeEnvironments.desktopRemote
      window.api.runtimeEnvironments.desktopRemote = async (command) =>
        command.action === 'computers'
          ? { enabled: true, computers: others(language), signInAgain }
          : {
              ...(await answer!(command)),
              account: 'fixture',
              trial,
              removed: removed(language)
            }
    },
    render: () => (
      <RuntimeServersPageProvider>
        <div className="space-y-6">
          <RuntimeShareComputerSection />
          <OtherComputers connect={async () => true} />
        </div>
      </RuntimeServersPageProvider>
    ),
    async interact() {
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
  })
}

function rows(
  language: Language,
  width: number,
  current: ConnectingComputer | null,
  asking?: string
) {
  return defineFixture({
    ...computerFixtureOptions(language, 0, 5, width, false),
    render: () => (
      <OtherComputerRows
        computers={others(language).slice(0, 2)}
        trial={current?.error === 'trial_needed'}
        current={current}
        asking={asking}
        onConnect={() => {}}
        onCancel={() => {}}
        onUseCode={() => {}}
        onSignedIn={() => {}}
      />
    )
  })
}

function notice(language: Language, name: string) {
  return defineFixture({
    ...computerFixtureOptions(language, 0, 5, 560, false),
    setup() {
      window.api.runtimeEnvironments.onComputerConnected = (callback) => {
        const timer = setTimeout(() => callback({ id: 'air', name }), 50)
        return () => clearTimeout(timer)
      }
    },
    render: () => (
      <div className="relative h-40 transform-gpu">
        <ComputerConnectedNotice />
        <Toaster />
      </div>
    ),
    async interact() {
      await new Promise((resolve) => setTimeout(resolve, 700))
    }
  })
}

export const zh = page('zh', 720)
export const en = page('en', 720)
export const zhTrial = page('zh', 720, true)
export const enTrial = page('en', 720, true)
export const zhNarrow = page('zh', 276)
export const enNarrow = page('en', 276)
export const zhNarrowest = page('zh', 248)
export const zhConnecting = rows('zh', 720, { id: 'air' })
export const enConnectingNarrow = rows('en', 276, { id: 'long' })
export const zhRemoved = rows('zh', 720, { id: 'air', error: 'computer_removed' })
export const enRemovedNarrow = rows('en', 276, { id: 'long', error: 'computer_removed' })
export const zhOlderOff = rows('zh', 720, { id: 'air', error: 'direct_off' })
export const zhTrialNeeded = rows('zh', 720, { id: 'air', error: 'trial_needed' })
const confirmSignIn = (language: Language, width: number) =>
  defineFixture({
    ...computerFixtureOptions(language, 0, 5, width, false),
    render: () => (
      <SignInAgainDialog
        connected={['Studio Mini', LONG]}
        onOpenChange={() => {}}
        onConfirm={() => {}}
      />
    )
  })

export const zhSignInAgainConfirm = confirmSignIn('zh', 560)
export const enSignInAgainConfirmNarrow = confirmSignIn('en', 360)
export const zhSame = rows('zh', 720, null, 'long')
export const enSameNarrow = rows('en', 276, null, 'long')
export const zhSignInAgain = page('zh', 720, false, true)
export const enSignInAgainNarrow = page('en', 276, false, true)
export const enPlan = rows('en', 440, { id: 'air', error: 'studio_plan_required' })
export const zhNotice = notice('zh', 'MacBook Air')
export const enNoticeLong = notice('en', LONG)
