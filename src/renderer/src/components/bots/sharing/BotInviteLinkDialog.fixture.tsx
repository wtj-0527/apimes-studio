import { defineFixture } from '../../../component-fixtures/component-fixture'
import { getDefaultSettings } from '#shared/orca-profiles/constants'
import type {
  SharedBotHostsState,
  SharedBotRequestView
} from '#shared/bots/shared-with-me/shared-bot-hosts'
import { installSharedBotHostCatalog } from '@/runtime/hosts/shared-bot-hosts/shared-bot-host-catalog'
import type { AccountInviteProofResult } from '#shared/apimes/account-email'
import { ConfirmationDialogProvider } from '../../dismiss/confirmation/confirmation-dialog'
import { BotSidebarNewMenu } from '../sidebar/BotSidebarNewMenu'
import { BotInviteLinkDialog } from './BotInviteLinkDialog'
import { VerifyEmailDialog } from './VerifyEmailDialog'

const REQUEST: SharedBotRequestView = {
  shareId: 'share-builder',
  botId: 'builder',
  botName: 'Release helper',
  ownerName: 'Sam Rivera',
  botPurpose: 'Drafts the release notes and checks every build before it ships.',
  agentCard: { mascot: 'H1', color: '#f4c4cf', services: ['github'] }
}

type Scene = {
  zh?: boolean
  email?: string
  signedIn?: boolean
  proof?: AccountInviteProofResult['status']
  requests?: SharedBotRequestView[]
}

/** An invite email's link, pressed Continue once `proof` says how the server answers. */
function scene({ zh, email = 'alex@example.com', signedIn = true, proof, requests = [] }: Scene) {
  const auth = {
    activeProfileId: 'fixture',
    configured: true,
    state: signedIn ? 'connected' : 'local',
    persistence: 'memory-only',
    ...(signedIn
      ? {
          cloud: {
            cloudProfileId: 'fixture',
            userId: 'fixture',
            email,
            displayName: 'Alex',
            linkedAt: 1
          }
        }
      : {})
  } as const
  return defineFixture({
    width: 520,
    store: {
      settings: { ...getDefaultSettings('/tmp'), uiLanguage: zh ? 'zh' : 'en' },
      orcaProfileAuthStatus: auth
    },
    setup() {
      window.api.orcaProfiles.authStatus = async () => auth
      publish({ hosts: [], sharing: true, requests, needsEmail: true })
      window.api.sharedBotHosts.proveByInvite = async () => ({ status: proof ?? 'failed' })
    },
    render: () => <BotInviteLinkDialog token="fixture" />,
    interact: () => {
      if (proof) {
        document.querySelector<HTMLElement>('[role="dialog"] button:last-of-type')?.click()
      }
    }
  })
}

function publish(state: SharedBotHostsState): void {
  Reflect.set(window.api, 'sharedBotHosts', {
    list: async () => state,
    onChanged: () => () => {},
    sendEmailCode: async () => ({ status: 'sent', email: 'a***@example.com' })
  })
  installSharedBotHostCatalog()
}

const LONG = 'a-very-long-account-name-for-wrapping.and-more@department.subsidiary.example.com'

export const confirm = scene({})
export const confirmChinese = scene({ zh: true, email: LONG })
export const signedOut = scene({ zh: true, signedIn: false })
export const wrongAccount = scene({ zh: true, proof: 'wrong-account' })
export const ended = scene({ proof: 'link-ended' })
export const endedChinese = scene({ zh: true, proof: 'link-ended' })
export const oldServer = scene({ zh: true, proof: 'unsupported' })
export const oneInvite = scene({ zh: true, proof: 'verified', requests: [REQUEST] })
export const twoInvites = scene({
  zh: true,
  proof: 'verified',
  requests: [REQUEST, { ...REQUEST, shareId: 'share-notes', botName: 'Notes' }]
})
export const noInvite = scene({ zh: true, proof: 'verified' })

/** The code entry, the way in while no invite email is at hand. */
export const code = defineFixture({
  width: 520,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } },
  setup: () => publish({ hosts: [], sharing: true, needsEmail: true }),
  render: () => <VerifyEmailDialog onClose={() => {}} />
})

export const newMenu = defineFixture({
  width: 420,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } },
  setup: () => publish({ hosts: [], sharing: true, needsEmail: true }),
  render: () => (
    <ConfirmationDialogProvider>
      <div className="h-80">
        <BotSidebarNewMenu
          open
          onOpenChange={() => {}}
          canCreateGroup
          onNewBot={() => {}}
          onImport={() => {}}
          onNewGroup={() => {}}
          onNewFolder={() => {}}
        />
      </div>
    </ConfirmationDialogProvider>
  )
})
