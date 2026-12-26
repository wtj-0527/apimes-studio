import { P2P_DIAGNOSTICS_STUN_URLS } from './p2p-diagnostics-contract'

// The WebViews handle ciphertext only. Both peers use ordered, reliable SCTP.
export function sessionPage(
  desktop = false,
  resilient = false,
  stun: readonly string[] = P2P_DIAGNOSTICS_STUN_URLS
) {
  return `(() => {
 const pc = new RTCPeerConnection({iceServers:${JSON.stringify(stun.length ? [{ urls: stun }] : [])}})
 const dc = pc.createDataChannel('paired-v1',{negotiated:true,id:0,ordered:true})
 ${desktop ? "const stats = globalThis.observeChannel?.('session',pc); stats?.attach(dc)" : ''}
 const pending = []
 let size = 0, wake, stopped = false, partial = '', queued = 0
 function emit(value) {
   if (stopped) return
   if (window.ReactNativeWebView) return window.ReactNativeWebView.postMessage(JSON.stringify(value))
   size += value.length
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
