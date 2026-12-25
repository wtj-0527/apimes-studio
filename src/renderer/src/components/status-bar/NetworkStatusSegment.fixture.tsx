import { Coffee, PanelsTopLeft } from 'lucide-react'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import { NetworkStatusSegment } from './NetworkStatusSegment'
import type { Device, NetworkStatus } from '../settings/runtime-environments/desktop-route-tag'

function example(status: NetworkStatus, mode = '', english = false, width = 480) {
  const first: Device = {
    id: 'a',
    environmentId: 'a',
    name: 'Mac Mini',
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
        : [first]
  const enabled = mode !== 'off'
  return defineFixture({
    width,
    store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: english ? 'en' : 'zh' } },
    setup() {
      window.api.runtimeEnvironments.desktopRemote = async () => ({
        enabled: true,
        devices,
        preferences: { direct: enabled, peer: enabled, relay: enabled && mode !== 'failed' }
      })
    },
    render: () => (
      <div className="flex flex-col justify-end bg-background" style={{ height: mode ? 480 : 48 }}>
        <div className="flex h-7 items-center justify-end gap-3 border-t bg-background px-3 text-muted-foreground">
          <Coffee className="size-3" />
          <NetworkStatusSegment />
          <PanelsTopLeft className="size-3.5" />
        </div>
      </div>
    ),
    async interact(frame) {
      await new Promise((resolve) => setTimeout(resolve, 150))
      if (mode) {
        frame.querySelector('button')?.click()
      }
      await new Promise((resolve) => setTimeout(resolve, 250))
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
export const controlled = example('direct', 'incoming')
export const disabled = example('offline', 'off')
export const unavailable = example('offline', 'failed')
export const reconnect = example('relay', 'retry')
export const narrow = example('relay', 'retry', true, 320)
export const english = example('peer', 'three', true)
