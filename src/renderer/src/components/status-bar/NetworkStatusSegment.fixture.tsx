import { Coffee, PanelsTopLeft } from 'lucide-react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { offerTeamSharing } from '@/runtime/hosts/shared-bot-hosts/team-sharing-offered.test-fixture'
import type { DesktopRoute } from '#shared/apimes/desktop-remote'
import type { SharedBotHostView } from '#shared/bots/shared-with-me/shared-bot-hosts'
import { ComputerNetwork } from '../settings/runtime-environments/ComputerNetwork'
import { NetworkStatusSegment } from './NetworkStatusSegment'
import type { Device, NetworkStatus } from '../settings/runtime-environments/desktop-route-tag'

const sharedAgent = (id: string, botName: string, route: DesktopRoute): SharedBotHostView => ({
  environmentId: id,
  shareId: id,
  botId: id,
  botName,
  ownerName: 'Dara',
  link: 'live',
  route,
  holds: false,
  held: []
})

function example(status: NetworkStatus, mode = '', english = false, width = 480) {
  const first: Device = {
    id: 'a',
    environmentId: 'a',
    name: 'Amber Mini',
    connecting: status === 'connecting',
    route: status === 'offline' || status === 'connecting' ? undefined : status,
    offerReconnect: mode === 'retry'
  }
  const devices: Device[] =
    mode === 'incoming'
      ? [{ id: 'b', name: 'Studio Air', online: true, route: 'direct' }]
      : mode === 'three'
        ? [
            first,
            { id: 'b', environmentId: 'b', name: 'Studio Air', route: 'direct' },
            { id: 'c', environmentId: 'c', name: 'ThinkPad', route: 'relay' }
          ]
        : mode === 'sharedOnly'
          ? []
          : [first]
  if (mode === 'mixed') {
    devices.push({ id: 'controller', name: 'Studio Air', online: true, route: 'direct' })
  }
  if (mode === 'speedTwo') {
    devices.push({ id: 'b', environmentId: 'b', name: 'Studio Air', route: 'direct' })
  }
  const speed = mode.startsWith('speed')
  let changed = false
  let active: string | undefined
  let cancelled = false
  const enabled = mode !== 'off'
  return defineFixture({
    width,
    store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: english ? 'en' : 'zh' } },
    setup() {
      changed = false
      active = undefined
      cancelled = false
      window.api.runtimeEnvironments.desktopRemote = async (command) => {
        if (command.action === 'setRoute' || command.action === 'reconnect') {
          changed = true
        }
        if (command.action === 'measure') {
          if (mode === 'speedRunning' || mode === 'speedCancel') {
            active = command.token
            return new Promise<never>(() => {})
          }
          return {
            enabled: true,
            probe: command.route === 'peer' ? { mbps: 216, ms: 18 } : { mbps: 2.4, ms: 76 }
          }
        }
        if (command.action === 'cancelMeasure') {
          cancelled = command.token === active
        }
        return {
          enabled: true,
          devices,
          preferences: { direct: enabled, peer: enabled, relay: enabled && mode !== 'failed' }
        }
      }
      if (mode.startsWith('shared')) {
        const hosts = [
          sharedAgent('s1', 'Release notes', 'peer'),
          sharedAgent('s2', 'Support triage', 'relay')
        ]
        void offerTeamSharing({ hosts, sharing: true })
      }
    },
    render: () =>
      mode === 'speedSettings' ? (
        <ComputerNetwork devices={devices} onClose={() => {}} />
      ) : (
        <div
          className="flex flex-col justify-end bg-background"
          style={{ height: mode === 'speedTwo' ? 760 : mode ? 680 : 48 }}
        >
          <div className="flex h-7 items-center justify-end gap-3 border-t bg-background px-3 text-muted-foreground">
            <Coffee className="size-3" />
            <NetworkStatusSegment />
            <PanelsTopLeft className="size-3.5" />
          </div>
        </div>
      ),
    async interact(frame) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      if (mode && mode !== 'speedSettings') {
        frame.querySelector('button')?.click()
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
      if (!speed) {
        return
      }
      const dialog = document.querySelector('[role="dialog"]')!
      const paint = () => new Promise<number>((resolve) => requestAnimationFrame(resolve))
      const peer = dialog
        .querySelectorAll<HTMLElement>('span:has(+ [role="switch"])')[1]
        ?.querySelector('span')
      if (!peer) {
        throw new Error('Missing peer label')
      }
      const target = peer.querySelector('span') ?? peer
      for (let i = 0; i < 4; i++) {
        target.click()
      }
      await paint()
      if (dialog.querySelector('h4')) {
        throw new Error('Speed panel revealed early')
      }
      target.click()
      await paint()
      if (mode === 'speedSettings') {
        if (dialog.querySelector('h4')) {
          throw new Error('Speed panel in settings')
        }
        return
      }
      if (status === 'offline') {
        if (!dialog.textContent.includes('电脑连接后才能测速')) {
          throw new Error('Missing offline hint')
        }
        return
      }
      const tests = dialog.querySelectorAll<HTMLButtonElement>('button[data-size="xs"]')
      if (tests.length !== devices.length * 2) {
        throw new Error('Unexpected speed groups')
      }
      if (mode === 'speedIdle' || mode === 'speedTwo') {
        return
      }
      tests[1]!.click()
      await paint()
      if (mode === 'speedRunning' && !tests[0]!.disabled) {
        throw new Error('Concurrent tests allowed')
      }
      if (mode === 'speedResults' && (tests[0]!.disabled || !tests[1]!.disabled)) {
        throw new Error('Unexpected cooldown')
      }
      if (mode === 'speedCancel') {
        frame.querySelector('button')?.click()
        await new Promise((resolve) => setTimeout(resolve, 250))
        if (!active || !cancelled) {
          throw new Error('Speed test was not cancelled')
        }
        frame.querySelector('button')?.click()
        await new Promise((resolve) => setTimeout(resolve, 250))
        if (document.querySelector('[role="dialog"] h4')) {
          throw new Error('Still expanded')
        }
      }
      await paint()
      if (changed) {
        throw new Error('Testing changed routes')
      }
    }
  })
}
export const direct = example('direct')
export const peer = example('peer')
export const relay = example('relay')
export const connecting = example('connecting')
export const offline = example('offline')
export const single = example('peer', 'one')
export const multiple = example('peer', 'three')
export const mixed = example('relay', 'mixed')
export const controlled = example('direct', 'incoming')
export const disabled = example('offline', 'off')
export const unavailable = example('offline', 'failed')
export const reconnect = example('relay', 'retry')
export const narrow = example('relay', 'retry', true, 320)
export const shared = example('direct', 'shared')
export const sharedOnly = example('peer', 'sharedOnly')
export const english = example('peer', 'three', true)

export const speedIdle = example('relay', 'speedIdle')
export const speedRunning = example('peer', 'speedRunning')
export const speedResults = example('relay', 'speedResults')
export const speedOffline = example('offline', 'speedOffline')
export const speedTwo = example('peer', 'speedTwo')
export const speedEnglish = example('peer', 'speedResults', true)
export const speedCancel = example('peer', 'speedCancel')
export const speedSettings = example('peer', 'speedSettings')
export const relayPanel = example('relay', 'one')
