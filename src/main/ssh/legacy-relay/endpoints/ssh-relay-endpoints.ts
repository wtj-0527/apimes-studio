import { createHash } from 'node:crypto'
import {
  isWindowsRemoteHost,
  joinRemotePath,
  type RemoteHostPlatform
} from '../../remote-host/ssh-remote-platform'
import { orcaFileName } from '../../../../shared/branding/apimes-machine-names'

function relayEndpointForHost(
  hostPlatform: RemoteHostPlatform,
  remoteDir: string,
  sockName: string
): string {
  if (!isWindowsRemoteHost(hostPlatform)) {
    return joinRemotePath(hostPlatform, remoteDir, sockName)
  }
  const endpointHash = createHash('sha256')
    .update(`${remoteDir}\0${sockName}`)
    .digest('hex')
    .slice(0, 20)
  return `\\\\.\\pipe\\${orcaFileName('orca-relay')}-${endpointHash}`
}

export function windowsRelayPipePathsForSocketName(
  hostPlatform: RemoteHostPlatform,
  remoteDir: string,
  sockName: string
): string[] {
  return [
    relayEndpointForHost(hostPlatform, remoteDir, sockName),
    relayEndpointForHost(hostPlatform, remoteDir, `${sockName}-fallback`)
  ]
}
