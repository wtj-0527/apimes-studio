import { createHash } from 'node:crypto'
import { PRIMARY_RUNTIME_METADATA_FILE } from '../../../shared/remote-runtime/bootstrap/runtime-bootstrap'
import { E2EE_KEYPAIR_FILENAME } from '../../../shared/remote-runtime/host-store/runtime-e2ee-keypair-file'
import {
  APIMES_DAEMON_LAUNCHER_FILENAME,
  APIMES_DAEMON_SERVER_ENTRY_FILENAME
} from '../../../shared/remote-runtime/orcad-distribution/orcad-artifacts'
import { APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE } from '../../../shared/remote-runtime/orcad-distribution/orcad-standalone-executable'
import { quotePosixShell } from '../../../shared/shell/launch/shell-argument-quoting'
import { APIMES_DAEMON_LOCK_FILE_NAME } from '../../orcad/instance-lock/orcad-instance-lock'
import { joinRemotePath, type RemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'
import {
  APIMES_DAEMON_READINESS_FILENAME,
  APIMES_DAEMON_READINESS_MAX_BYTES
} from './orcad-remote-host-support'
import { posixSlotLaunchGuardCommands } from './orcad-remote-pid-marker'
import { selectOrcadSlotRuntimeCommand } from './orcad-remote-runtime'

const GUARD_SHARED_SHELL_NAMES = new Set(
  (
    'apimes_studio_pid apimes_studio_ldir apimes_studio_llock apimes_studio_login_umask apimes_studio_lboot apimes_studio_lmid apimes_studio_data_boot ' +
    'apimes_studio_dbt apimes_studio_pbt apimes_studio_dbb apimes_studio_flk apimes_studio_fin_boot apimes_studio_inst_lock apimes_studio_meta_file apimes_studio_rfile ' +
    'apimes_studio_lock_claim apimes_studio_guard_abort apimes_studio_wstep apimes_studio_ticket apimes_studio_spid apimes_studio_alive apimes_studio_args ' +
    'apimes_studio_matches_slot apimes_studio_runtime apimes_studio_runtime_flags apimes_studio_wait_exec ' +
    'apimes_studio_sd apimes_studio_ud apimes_studio_pick_rt apimes_studio_legacy_rt'
  ).split(' ')
)

/** Shortens guard-internal `orcad_*` shell identifiers at emit time so WSL launches stay well within Windows command budgets. */
export function compactPosixGuardShell(parts: readonly string[]): string {
  const map = new Map<string, string>()
  let idx = 0
  return parts.join(' ').replace(/(?<![/.])\borcad_[a-z0-9_]+\b/gu, (name) => {
    if (GUARD_SHARED_SHELL_NAMES.has(name)) {
      return name
    }
    const existing = map.get(name)
    if (existing) {
      return existing
    }
    const short = `_o${idx++}`
    map.set(name, short)
    return short
  })
}

const CROSS_NS_HELLO =
  '{"type":"e2ee_hello","v":2,"clientPublicKeyB64":"CQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=","clientNonceB64":"AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=","capabilities":{"framing":[2],"payloadKinds":["text","binary"]},"context":{"protocol":"orca-mobile-e2ee","initiator":"mobile","responder":"desktop","transport":"direct"}}'

const CROSS_NS_NODE_SOCKET_PROBE =
  '(()=>{const fs=require("node:fs"),net=require("node:net"),pt=require("node:path"),[m,l,rf]=process.argv.slice(-3),' +
  'E=(v)=>{console.log(v);process.exit(0)},X=(p)=>fs.existsSync(p);' +
  'let s="",w="",kp="";try{if(fs.statSync(m).size<=65536){const d=JSON.parse(fs.readFileSync(m,"utf8"));' +
  'const ts=Array.isArray(d.transports)?d.transports:(d.transport?[d.transport]:[]);' +
  'const u=ts.find((t)=>t&&t.kind==="unix"&&typeof t.endpoint==="string");s=u?u.endpoint:"";' +
  'const wt=ts.find((t)=>t&&t.kind==="websocket"&&typeof t.endpoint==="string");w=wt?wt.endpoint:"";}}catch{}' +
  `try{const kf=pt.join(pt.dirname(m),${JSON.stringify(E2EE_KEYPAIR_FILENAME)});if(fs.statSync(kf).size<=65536){const k=JSON.parse(fs.readFileSync(kf,"utf8"));if(typeof k.publicKeyB64==="string")kp=k.publicKeyB64;}}catch{}` +
  `if(!s&&!w&&!X(l)&&rf){try{const st=fs.statSync(rf);if(st.size>0&&st.size<=${APIMES_DAEMON_READINESS_MAX_BYTES}){for(const ln of fs.readFileSync(rf,"utf8").split(/\\r?\\n/)){if(ln.includes("orca_server_ready")){const j=JSON.parse(ln);if(typeof j.boundEndpoint==="string"){w=j.boundEndpoint;break;}}}}}catch{}}` +
  `const hp=Buffer.from(${JSON.stringify(CROSS_NS_HELLO)}),wf=Buffer.concat([Buffer.from([0x81,0xfe,hp.length>>8,hp.length&255,0,0,0,0]),hp]);` +
  'function tcp(er){try{const u=new URL(w);if(u.protocol!=="ws:")return false;' +
  'const h=u.hostname.replace(/^\\[|\\]$/g,""),p=Number(u.port||80);let buf=Buffer.alloc(0),sent=false,fin=false;' +
  'const done=(v)=>{if(!fin){fin=true;clearTimeout(tm);t.destroy();E(v);}};' +
  'const t=net.createConnection({host:h,port:p});const tm=setTimeout(()=>done("UNKNOWN"),1000);t.setTimeout(1000);' +
  't.on("connect",()=>{t.write(`GET / HTTP/1.1\\r\\nHost: ${u.host}\\r\\nUpgrade: websocket\\r\\nConnection: Upgrade\\r\\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\\r\\nSec-WebSocket-Version: 13\\r\\n\\r\\n`);});' +
  't.on("data",(ch)=>{buf=Buffer.concat([buf,ch]);if(buf.length>8192)return done("UNKNOWN");' +
  'if(buf.length>=5&&!buf.subarray(0,5).toString("latin1").startsWith("HTTP/"))return done(er);' +
  'const i=buf.indexOf("\\r\\n\\r\\n");if(i<0)return;' +
  'const st=buf.subarray(0,i).toString("latin1");if(!/^HTTP\\/1\\.1 101\\b/i.test(st))return done(/^HTTP\\/1\\.[01] (?:[23]\\d\\d|40[1345])\\b/i.test(st)?er:"UNKNOWN");' +
  'if(!sent){sent=true;t.write(wf);}' +
  'const b=buf.subarray(i+4);if(b.length<2)return;' +
  'let ln=b[1]&127,o=2;if(ln===126){if(b.length<4)return;ln=(b[2]<<8)|b[3];o=4;}else if(ln===127)return done("UNKNOWN");' +
  'if(b.length<o+ln)return;const f=b.subarray(o,o+ln).toString("utf8");' +
  'if((b[0]&15)===8)return done(f.includes("Invalid e2ee_hello")?"BUSY":"UNKNOWN");' +
  'try{const j=JSON.parse(f);done(j&&j.type==="e2ee_ready"?(!kp||j.desktopPublicKeyB64===kp?"BUSY":typeof j.desktopPublicKeyB64==="string"?er:"UNKNOWN"):"UNKNOWN");}catch{done("UNKNOWN");}});' +
  't.on("end",()=>done("UNKNOWN"));t.on("close",()=>done("UNKNOWN"));t.on("timeout",()=>done("UNKNOWN"));' +
  't.on("error",(te)=>done(te&&te.code==="ECONNREFUSED"?er:"UNKNOWN"));return true;}catch{return false;}}' +
  'if(!s){if(w&&tcp(X(l)?"MISSING_SOCK":"CLEAN"))return;E(X(l)||X(m)?"BAD_META":"CLEAN");}' +
  'const c=net.createConnection(s);c.setTimeout(1000);' +
  'c.on("connect",()=>{c.destroy();E("BUSY");});c.on("timeout",()=>{c.destroy();E("UNKNOWN");});' +
  'c.on("error",(e)=>{if(e&&e.code==="ECONNREFUSED"){if(w&&tcp("REFUSED"))return;E("REFUSED");}' +
  'if(e&&e.code==="ENOENT"){const er=X(l)?"MISSING_SOCK":"CLEAN";if(w&&tcp(er))return;E(er);}E("UNKNOWN");});})();'

/** Probes the shared Unix/WebSocket runtime across PID namespaces: prints REFUSED, MISSING_SOCK, CLEAN, BAD_META, BUSY, or UNKNOWN. */
export function posixCrossNamespaceDeadProbeCommand(
  host: RemoteHostPlatform,
  userDataDir: string,
  remoteInstallDir: string,
  legacyNodePath = '',
  options: { useSlotRuntimeFn?: string; useDataDirVar?: string; useReadinessVar?: string } = {}
): string {
  const metaPath = options.useDataDirVar
    ? `"$${options.useDataDirVar}/${PRIMARY_RUNTIME_METADATA_FILE}"`
    : quotePosixShell(joinRemotePath(host, userDataDir, PRIMARY_RUNTIME_METADATA_FILE))
  const lockPath = options.useDataDirVar
    ? `"$${options.useDataDirVar}/${APIMES_DAEMON_LOCK_FILE_NAME}"`
    : quotePosixShell(joinRemotePath(host, userDataDir, APIMES_DAEMON_LOCK_FILE_NAME))
  const readinessPath = options.useReadinessVar ? `"$${options.useReadinessVar}"` : '""'
  const nodeProbe = quotePosixShell(CROSS_NS_NODE_SOCKET_PROBE)
  const selectRt =
    options.useSlotRuntimeFn ??
    selectOrcadSlotRuntimeCommand(host, remoteInstallDir, legacyNodePath)
  const slotProbe =
    `{ unset BUN_OPTIONS BUN_BE_BUN; ${selectRt} && ` +
    'if [ -f "$(dirname "$apimes_studio_runtime")/.aot" ] && [ "$(cat "$(dirname "$apimes_studio_runtime")/.aot" 2>/dev/null)" = "1" ]; then ' +
    '"$apimes_studio_runtime" --apimes-studio-internal-child cross-ns-socket-probe "$apimes_studio_np_m" "$apimes_studio_np_l" "$apimes_studio_np_r" || ' +
    '{ apimes_studio_np_f="${apimes_studio_llock:-$(dirname "$apimes_studio_np_m")/.apimes-studiod-probe}.p.$$.cjs"; trap \'rm -f "$apimes_studio_np_f" 2>/dev/null\' EXIT; printf "%s" "$apimes_studio_np_js" > "$apimes_studio_np_f" 2>/dev/null && ' +
    '"$apimes_studio_runtime" --apimes-studio-internal-child run-script "$apimes_studio_np_f" "$apimes_studio_np_m" "$apimes_studio_np_l" "$apimes_studio_np_r"; }; ' +
    'else BUN_BE_BUN=1 "$apimes_studio_runtime" -e "$apimes_studio_np_js" "$apimes_studio_np_m" "$apimes_studio_np_l" "$apimes_studio_np_r"; fi; }'
  return (
    `apimes_studio_np_m=${metaPath}; apimes_studio_np_l=${lockPath}; apimes_studio_np_r=${readinessPath}; ` +
    'if [ ! -e "$apimes_studio_np_l" ] && [ ! -e "$apimes_studio_np_m" ] && { [ -z "$apimes_studio_np_r" ] || [ ! -s "$apimes_studio_np_r" ]; }; then echo CLEAN; ' +
    `else apimes_studio_np_js=${nodeProbe}; apimes_studio_np_res=; ` +
    `apimes_studio_np_res=$( ( ${slotProbe} ) 2>/dev/null ) || apimes_studio_np_res=; ` +
    'if [ -z "$apimes_studio_np_res" ] && command -v node >/dev/null 2>&1; then apimes_studio_np_res=$(node -e "$apimes_studio_np_js" "$apimes_studio_np_m" "$apimes_studio_np_l" "$apimes_studio_np_r" 2>/dev/null) || apimes_studio_np_res=; fi; ' +
    'echo "${apimes_studio_np_res:-UNKNOWN}"; fi'
  )
}

/** Builds the compacted slot launch guard bound to `$apimes_studio_sd`, `$apimes_studio_ud`, `$apimes_studio_pid`, and `apimes_studio_pick_rt`. */
export function buildCompactSlotLaunchGuard(
  host: RemoteHostPlatform,
  spec: { remoteInstallDir: string; userDataDir: string; nodePath: string }
): string {
  const slotBootTag = createHash('sha256').update(spec.remoteInstallDir).digest('hex').slice(0, 16)
  const compacted = compactPosixGuardShell(
    posixSlotLaunchGuardCommands({
      host,
      lockPath: '"$apimes_studio_sd/.apimes-studiod-launch.lock"',
      pidFile: '"$apimes_studio_pid"',
      readinessFile: `"$apimes_studio_sd/${APIMES_DAEMON_READINESS_FILENAME}"`,
      slotBootTag,
      crossNsProbe: posixCrossNamespaceDeadProbeCommand(
        host,
        spec.userDataDir,
        spec.remoteInstallDir,
        spec.nodePath,
        {
          useSlotRuntimeFn: 'apimes_studio_pick_rt',
          useDataDirVar: 'apimes_studio_ud',
          useReadinessVar: 'apimes_studio_rfile'
        }
      ),
      launcher: `"$apimes_studio_sd/${APIMES_DAEMON_LAUNCHER_FILENAME}"`,
      server: `"$apimes_studio_sd/${APIMES_DAEMON_SERVER_ENTRY_FILENAME}"`,
      standalone: `"$apimes_studio_sd/${APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE}"`
    })
  )
  return `apimes_studio_legacy_rt=${quotePosixShell(spec.nodePath)}; ${compacted}`
}
