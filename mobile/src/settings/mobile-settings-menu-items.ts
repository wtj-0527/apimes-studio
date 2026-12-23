import {
  Bell,
  Globe,
  Info,
  MessageCircle,
  MessageSquare,
  Mic,
  MonitorSmartphone,
  Shield,
  SunMoon,
  Terminal,
  Wrench
} from '../components/icons/app-icons'
import type { MobileSettingsMenuItem } from './mobile-settings-menu'
import type { Translate } from '../i18n/mobile-i18n'
import {
  APIMES_FEEDBACK_REPO_URL,
  APIMES_STUDIO_PRIVACY_URL
} from '../../../src/shared/apimes/apimes-studio-downloads'

/** Settings' groups: paired hosts, how the app looks and sounds, its surfaces, then help. */
export function mobileSettingsMenuGroups({
  push,
  openExternal,
  appearanceValue,
  t
}: {
  push: (route: string) => void
  openExternal: (url: string) => void
  appearanceValue?: string
  t: Translate
}): [
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[],
  MobileSettingsMenuItem[]
] {
  return [
    [
      {
        id: 'hosts',
        label: t('diagnostics.useTroubleshootDiagnostics.hosts', 'Hosts'),
        icon: MonitorSmartphone,
        onPress: () => push('/host-settings')
      }
    ],
    [
      {
        id: 'appearance',
        label: t('settings.menuItems.appearance', 'Appearance'),
        icon: SunMoon,
        value: appearanceValue,
        onPress: () => push('/appearance-settings')
      },
      {
        id: 'notifications',
        label: t('settings.menuItems.notifications', 'Notifications'),
        icon: Bell,
        onPress: () => push('/notifications')
      },
      {
        id: 'voice',
        label: t('settings.menuItems.voice', 'Voice'),
        icon: Mic,
        onPress: () => push('/voice-settings')
      }
    ],
    [
      {
        id: 'terminal',
        label: t('settings.menuItems.terminal', 'Terminal'),
        icon: Terminal,
        onPress: () => push('/terminal-settings')
      },
      {
        id: 'nativeChat',
        label: t('settings.menuItems.chat', 'Chat'),
        icon: MessageSquare,
        onPress: () => push('/native-chat-settings')
      },
      {
        id: 'browser',
        label: t('settings.menuItems.browser', 'Browser'),
        icon: Globe,
        onPress: () => push('/browser-settings')
      }
    ],
    [
      {
        id: 'feedback',
        label: t('settings.feedback.title', 'Send feedback'),
        icon: MessageCircle,
        external: true,
        onPress: () => openExternal(APIMES_FEEDBACK_REPO_URL)
      },
      {
        id: 'troubleshoot',
        label: t('settings.menuItems.troubleshooting', 'Troubleshooting'),
        icon: Wrench,
        onPress: () => push('/troubleshoot')
      },
      {
        id: 'about',
        label: t('settings.menuItems.about', 'About'),
        icon: Info,
        onPress: () => push('/about')
      },
      {
        id: 'privacyPolicy',
        label: t('settings.menuScreen.privacyPolicy', 'Privacy policy'),
        icon: Shield,
        external: true,
        onPress: () => openExternal(APIMES_STUDIO_PRIVACY_URL)
      }
    ]
  ]
}
