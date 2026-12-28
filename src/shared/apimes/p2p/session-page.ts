import { P2P_DIAGNOSTICS_STUN_URLS } from './p2p-diagnostics-contract'

// Only the verdict leaves the page. Masked addresses and unselected pairs are inconclusive.
const inspectLan = `
 function prefix(candidate) {
   if (!candidate || !['host','srflx','prflx'].includes(candidate.candidateType)) return
   const ip = candidate.address || candidate.ip
   if (typeof ip !== 'string') return
   if (/^(10[.]|192[.]168[.]|172[.](1[6-9]|2[0-9]|3[01])[.])/.test(ip) &&
       ip.split('.').length === 4 && ip.split('.').every(n=>/^[0-9]{1,3}$/.test(n) && +n<256)) {
     return ip.slice(0,ip.lastIndexOf('.'))
   }
   if (!/^[a-f0-9:]+$/i.test(ip) || !ip.includes(':')) return
   const v6 = new URL('http://['+ip+']/').hostname.slice(1,-1)
   if (!/^(?:[23][a-f0-9]{3}|f[cd][a-f0-9]{2}):/.test(v6) || v6.startsWith('fd7a:115c:a1e0:')) return
   const [left,right] = v6.split('::')
   const head = left.split(':')
   const tail = right ? right.split(':') : []
   return [...head,...Array(8-head.length-tail.length).fill('0'),...tail].slice(0,4).join(':')
 }
 let revision = 0
 async function inspectRoute() {
   const current = ++revision
   let lan = false
   try {
     const stats = await pc.getStats()
     const transport = Array.from(stats.values()).find(row=>row.type==='transport' && row.selectedCandidatePairId)
     const pair = stats.get(transport?.selectedCandidatePairId)
     if (pair?.type==='candidate-pair' && pair.state==='succeeded') {
       const local = prefix(stats.get(pair.localCandidateId))
       lan = !!local && local === prefix(stats.get(pair.remoteCandidateId))
     }
   } catch {}
   if(current===revision) emit({lan})
 }
 dc.addEventListener('open',()=>{
   pc.sctp?.transport?.iceTransport?.addEventListener('selectedcandidatepairchange',inspectRoute)
   inspectRoute()
 })
 pc.addEventListener('iceconnectionstatechange',()=>{if(dc.readyState==='open') inspectRoute()})
`

// The WebViews handle ciphertext only. Both peers use ordered, reliable SCTP.
export function sessionPage(
  desktop = false,
  resilient = false,
  stun: readonly string[] = P2P_DIAGNOSTICS_STUN_URLS,
  lan = !desktop
) {
  return `(() => {
 const pc = new RTCPeerConnection({iceServers:${JSON.stringify(stun.length ? [{ urls: stun }] : [])}})
 const dc = pc.createDataChannel('paired-v1',{negotiated:true,id:0,ordered:true})
 ${desktop ? "const stats = globalThis.observeChannel?.('session',pc); stats?.attach(dc)" : ''}
 ${lan ? inspectLan : ''}
 const pending = []
 let size = 0, wake, stopped = false, partial = '', queued = 0
 function emit(value) {
   if (stopped) return
   if (window.ReactNativeWebView) return window.ReactNativeWebView.postMessage(JSON.stringify(value))
   size += value.length || 0
   if (size > 16777216) return stop()
   pending.push(value)
   if (wake) wake()
 }
 function stop(){
   if(stopped) return
   stopped = true
   pc.close()
   if(window.ReactNativeWebView) window.ReactNativeWebView.postMessage('"closed"')
   if(wake) wake()
 }
 window.readPeer = async () => {
   if (!pending.length && !stopped) await new Promise(resolve => wake=resolve)
   wake = null
   size = 0
   return stopped ? null : pending.splice(0)
 }
 dc.onclose = dc.onerror = stop
 pc.onconnectionstatechange = () => {
   if(['failed','closed'${resilient ? '' : ",'disconnected'"}].includes(pc.connectionState)) stop()
 }
 dc.onopen = () => emit('ready')
 dc.onmessage = ({data}) => {
   if(typeof data !== 'string' || data.length < 2 || data.length > 16385 ||
      !['+','.'].includes(data[0]) || partial.length + data.length > 8388609) return stop()
   partial += data.slice(1)
   if(data[0]==='.') {
     if(!['b','t'].includes(partial[0])) return stop()
     emit(partial)
     partial=''
   }
 }
 const frames=[]
 dc.bufferedAmountLowThreshold=131072
 function flush(){
   try {
     while(frames.length && dc.bufferedAmount<262144){
       const frame=frames[0]
       const end=Math.min(frame.offset+16384,frame.data.length)
       const chunk=(end===frame.data.length?'.':'+')+frame.data.slice(frame.offset,end)
       dc.send(chunk)
       ${desktop ? 'stats?.sent(chunk)' : ''}
       frame.offset=end
       if(end===frame.data.length){
         queued-=frame.data.length
         frames.shift()
         emit('ack:'+frame.data.length)
       }
     }
   } catch {stop()}
 }
 dc.onbufferedamountlow=flush
 window.writePeer=data=>{
   if(stopped || dc.readyState!=='open'||data.length>8388608||(queued+=data.length)>16777216) return stop()
   frames.push({data,offset:0})
   flush()
 }
 window.answerPeer=sdp=>pc.setRemoteDescription({type:'answer',sdp}).catch(stop)
 window.startPeer=async offer=>{
   if(offer) await pc.setRemoteDescription({type:'offer',sdp:offer})
   await pc.setLocalDescription(offer?await pc.createAnswer():await pc.createOffer())
   if(pc.iceGatheringState!=='complete') await new Promise(resolve=>{
     pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete')resolve()}
     setTimeout(resolve,5000)
   })
   ${desktop ? "stats?.gathered(pc.iceGatheringState==='complete')" : ''}
   return pc.localDescription.sdp
 }
})()`
}
export const SESSION_PAGE = sessionPage()
