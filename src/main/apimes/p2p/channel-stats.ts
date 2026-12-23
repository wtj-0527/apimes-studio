import type { Attempt } from './phone-stats'

// One outstanding read per channel. Only numeric deltas and lifecycle flags cross the bridge.
export const CHANNEL_STATS = String.raw`(() => {
 const streams = new Map()
 globalThis.readChannelStats = key => streams.get(key)?.read()
 globalThis.observeChannel = (key, pc) => {
  try {
   let wake, opened = false, bytes = 0, ended, gathering = false
   const notify = () => wake?.()
   const finish = reason => {
    if (ended) return
    ended = reason
    notify()
   }
   const stream = {
    async read() {
     if (!opened && !bytes && !ended && !gathering) await new Promise(resolve => wake = resolve)
     wake = null
     const result = {opened,bytes,ended,gathering}
     opened = false
     gathering = false
     bytes = 0
     if (ended) streams.delete(key)
     return result
    },
    gathered(complete) { if(!complete){ gathering = true; notify() } },
    sent(data) {
     try {
      bytes += typeof data === 'string'
       ? (/[^\x00-\x7f]/.test(data) ? new TextEncoder().encode(data).length : data.length)
       : data.byteLength ?? data.size
      notify()
     } catch {}
    },
    attach(dc) {
     try {
      const open = () => { opened = true; notify() }
      if (dc.readyState === 'open') open()
      else dc.addEventListener('open', open, {once:true})
      dc.addEventListener('message', e => stream.sent(e.data))
      dc.addEventListener('error', () => finish('lost'))
      dc.addEventListener('close', () => finish('closed'))
     } catch {}
    },
    close: () => finish('closed')
   }
   pc.addEventListener('connectionstatechange', () => {
    if (pc.connectionState==='failed' || (key==='session' && pc.connectionState==='disconnected')) finish('lost')
    if (pc.connectionState === 'closed') finish('closed')
   })
   streams.set(key,stream)
   return stream
  } catch {}
 }
})();`

type Delta = { opened: boolean; bytes: number; ended?: 'lost' | 'closed'; gathering: boolean }

export function watchChannel(
  run: (script: string) => Promise<Delta | undefined>,
  key: string,
  attempt: Attempt
) {
  const read = async () => {
    while (true) {
      const delta = await run(`readChannelStats(${JSON.stringify(key)})`)
      if (!delta) {
        return
      }
      if (delta.gathering) {
        attempt.gatherExpired()
      }
      if (delta.opened) {
        attempt.connected()
      }
      attempt.bytes(delta.bytes)
      if (delta.ended) {
        attempt.end(delta.ended)
        return
      }
    }
  }
  void read().catch(() => {})
}
