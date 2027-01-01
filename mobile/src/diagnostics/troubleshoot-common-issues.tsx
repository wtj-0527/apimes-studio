import type { Translate } from '../i18n/mobile-i18n'
import { endpointPort } from '../transport/hosts/host-endpoint'
import { apimesStudioPlanTroubleshootSections } from './apimes-troubleshoot-studio-plan'
import { isTailscaleEndpoint } from '../../../src/shared/remote-runtime/remote-runtime-tailscale-hint'
import { isApimesForkActive } from '../../../src/shared/branding/apimes-fork-mode'

export type TroubleshootSection = {
  id: string
  title: string
  steps: string[]
}

export function troubleshootCommonIssues(
  t: Translate,
  endpoints: readonly string[] = []
): TroubleshootSection[] {
  const ports = new Set(
    endpoints.map((endpoint) => {
      const port = endpointPort(endpoint)
      if (port) {
        return port
      }
      try {
        const url = new URL(endpoint)
        if (url.protocol === 'wss:') {
          return '443'
        }
        if (url.protocol === 'ws:') {
          return '80'
        }
      } catch {
        // Unreadable legacy endpoints keep the default firewall advice.
      }
      return '6768'
    })
  )
  if (ports.size === 0) {
    ports.add('6768')
  }
  // APIMes fork layer: phones reach APIMes Studio through the Premium Relay, else the same network.
  // Tailscale still works for whoever sets it up, but the app never suggests it (王总 12-10):
  // 100.64.0.0/10 is also carrier-grade NAT, so the address alone would mislabel ordinary hosts.
  const apimes = isApimesForkActive()
  const usesTailscale = !apimes && endpoints.some((endpoint) => isTailscaleEndpoint(endpoint))
  const sections: TroubleshootSection[] = [
    ...apimesStudioPlanTroubleshootSections(t),
    {
      id: 'wifi',
      title: t('diagnostics.troubleshootCommonIssues.wifiIssue', 'Not on the same Wi-Fi'),
      steps: [
        apimes
          ? t(
              'apimes.troubleshoot.sameNetwork',
              'A direct connection needs both devices on the same network; away from it, the phone connects through the Premium Relay.'
            )
          : t(
              'diagnostics.troubleshootCommonIssues.sameNetwork',
              'Both devices must be on the same LAN (unless connected through Tailscale).'
            ),
        t(
          'diagnostics.troubleshootCommonIssues.sameSubnet',
          'Ethernet and WiFi must share the same subnet.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.reconnectWifi',
          'Try reconnecting WiFi on both devices.'
        )
      ]
    },
    ...Array.from(ports, (port) => ({
      id: `firewall-${port}`,
      title: t('diagnostics.troubleshootCommonIssues.firewallIssue', 'Port {{port}} is blocked', {
        port
      }),
      steps: [
        t(
          'diagnostics.troubleshootCommonIssues.macosFirewall',
          'macOS: System Settings → Network → Firewall — allow APIMes.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.windowsFirewall',
          'Windows: Defender Firewall → Allow app — enable APIMes for Private networks.'
        ),
        t('diagnostics.troubleshootCommonIssues.linuxFirewall', 'Linux: sudo ufw allow {{port}}', {
          port
        }),
        t(
          'diagnostics.troubleshootCommonIssues.restrictedNetwork',
          'Corporate/school networks may block P2P — try a personal hotspot.'
        )
      ]
    })),
    {
      id: 'desktop',
      title: t(
        'diagnostics.troubleshootCommonIssues.desktopIssue',
        'APIMes isn’t running on the computer'
      ),
      steps: [
        t(
          'diagnostics.troubleshootCommonIssues.openDesktop',
          'APIMes must be open on your desktop to accept connections.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.restartDesktop',
          'Try restarting APIMes — the companion server starts on launch.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.pairAfterUpdate',
          'After an update, you may need to re-pair via QR code.'
        )
      ]
    },
    {
      id: 'timeout',
      title: t('diagnostics.troubleshootCommonIssues.timeoutIssue', 'The connection times out'),
      steps: [
        t(
          'diagnostics.troubleshootCommonIssues.wifiSignal',
          'Check WiFi signal strength on your phone.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.retryHost',
          'Go back to the computer list and tap your computer to retry.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.restartBothApps',
          'Restart both apps if timeouts persist.'
        )
      ]
    },
    {
      id: 'tailscale',
      title: t('diagnostics.troubleshootCommonIssues.tailscaleIssue', 'Tailscale can’t reach it'),
      steps: [
        t(
          'diagnostics.troubleshootCommonIssues.keepTailscaleOn',
          'Host addresses like 100.x.x.x or *.ts.net connect through Tailscale — keep it ON.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.restartTailscale',
          'iOS/Android can silently wedge the tunnel: toggle Tailscale off and back on in the Tailscale app.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.checkTailnet',
          'Check the desktop is awake and shows as connected in your tailnet.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.updateTailscale',
          'Update the Tailscale app — recent releases fix reconnect bugs.'
        )
      ]
    },
    {
      id: 'vpn',
      title: t('diagnostics.troubleshootCommonIssues.vpnIssue', 'Another VPN is on'),
      steps: [
        apimes
          ? t(
              'apimes.troubleshoot.vpnRouting',
              'A VPN can route local traffic through a remote server.'
            )
          : t(
              'diagnostics.troubleshootCommonIssues.vpnRouting',
              'Non-Tailscale VPNs can route local traffic through a remote server.'
            ),
        t(
          'diagnostics.troubleshootCommonIssues.disableVpn',
          'Disable that VPN or enable split tunneling / "Allow LAN".'
        )
      ]
    },
    {
      id: 'notifications',
      title: t(
        'diagnostics.troubleshootCommonIssues.notificationsIssue',
        'Notifications don’t arrive'
      ),
      steps: [
        t(
          'diagnostics.troubleshootCommonIssues.allowNotifications',
          'Check that system settings allow APIMes notifications and that Focus or Do Not Disturb is off.'
        ),
        t(
          'diagnostics.troubleshootCommonIssues.notificationNetwork',
          'Try cellular or another Wi-Fi network. If alerts arrive after switching, your network may be delaying delivery.'
        )
      ]
    }
  ]
  return usesTailscale ? sections : sections.filter((section) => section.id !== 'tailscale')
}
