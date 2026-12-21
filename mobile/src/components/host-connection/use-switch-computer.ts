import { useCallback } from 'react'
import type { BridgeRpcClient } from '../../mobile-web-shell/bridge/client-state/bridge-rpc-client-contract'
import { BRIDGE_CHOOSE_COMPUTER_VERB } from '../../mobile-web-shell/bridge/native-capabilities/bridge-choose-computer-verb'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'

type PageBridgeClient = RpcClient & Pick<BridgeRpcClient, 'callNativeVerb' | 'getShellSession'>

function isPageBridge(client: RpcClient | null): client is PageBridgeClient {
  return (
    client !== null &&
    'callNativeVerb' in client &&
    typeof client.callNativeVerb === 'function' &&
    'getShellSession' in client &&
    typeof client.getShellSession === 'function'
  )
}

/** Asks the phone to show its other computers and open the one picked; null where the phone can't. */
export function useSwitchComputer(client: RpcClient | null): (() => void) | null {
  const granted =
    isPageBridge(client) &&
    client.getShellSession()?.grants.native.includes(BRIDGE_CHOOSE_COMPUTER_VERB) === true
  const choose = useCallback(() => {
    if (isPageBridge(client)) {
      // The shell opens the picked computer itself; a dismissed sheet changes nothing.
      void client.callNativeVerb(BRIDGE_CHOOSE_COMPUTER_VERB, {}).catch(() => undefined)
    }
  }, [client])
  return granted ? choose : null
}
