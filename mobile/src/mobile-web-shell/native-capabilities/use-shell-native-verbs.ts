import { serveShare } from '../../incoming-share/inbox'
import type { ReactNode } from 'react'
import { processDeviceStore } from '../../device-store/device-store'
import { useNativeHostFileVerbs } from '../../platform/host-file-handoff/use-native-host-file-verbs'
import { useNativeImageActions } from '../../platform/image-actions/native-image-actions'
import { useNativeDeviceVerbs } from '../../platform/use-native-device-verbs'
import { BRIDGE_CHOOSE_COMPUTER_VERB } from '../bridge/native-capabilities/bridge-choose-computer-verb'
import {
  isBridgeHostFileVerb,
  storageReadParamsSchema,
  type BridgeNativeVerb
} from '../bridge/native-capabilities/bridge-native-verbs'
import { BRIDGE_STORE_VERB } from '../bridge/native-capabilities/bridge-store-verb'
import { useShellComputerChooser } from '../presentation/use-shell-computer-chooser'
import { serveDeviceStoreVerb } from './device-store-verb-server'

/** Every native verb a page may call, served for this page session; `sheet` is the chooser it may open. */
export function useShellNativeVerbs(args: {
  hostId: string
  pathname: string
  sessionId: string | null
  reportsSkippedMedia: boolean
  readWorkspaceKey: (key: string) => Promise<string | null>
}): { serve: (verb: BridgeNativeVerb, params: unknown) => Promise<unknown>; sheet: ReactNode } {
  const { hostId, sessionId, readWorkspaceKey } = args
  // Create the media registry before the bridge; staged files belong to this page session.
  const serveDeviceVerb = useNativeDeviceVerbs(sessionId, hostId, args.reportsSkippedMedia)
  const serveHostFile = useNativeHostFileVerbs(hostId, sessionId)
  const serveImageAction = useNativeImageActions(sessionId)
  const computerChooser = useShellComputerChooser(hostId, args.pathname)
  const serve = (verb: BridgeNativeVerb, params: unknown): Promise<unknown> =>
    // Read the shell's storage for this host.
    verb === 'native.share.inbox'
      ? serveShare(hostId, params)
      : verb === 'native.storage.read'
        ? readWorkspaceKey(storageReadParamsSchema.parse(params).key).then((value) => ({ value }))
        : isBridgeHostFileVerb(verb)
          ? serveHostFile(verb, params)
          : verb === 'native.image.act'
            ? serveImageAction(params)
            : verb === BRIDGE_STORE_VERB
              ? serveDeviceStoreVerb(processDeviceStore(), hostId, params)
              : verb === BRIDGE_CHOOSE_COMPUTER_VERB
                ? computerChooser.choose()
                : serveDeviceVerb(verb, params)
  return { serve, sheet: computerChooser.sheet }
}
