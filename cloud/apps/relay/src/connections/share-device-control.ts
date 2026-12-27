import {
  RELAY_HOST_CAPABILITY_SHARE_DEVICES,
  ShareDeviceDeclareSchema,
  type ShareDeviceDeclared,
  type ShareDeviceOffer
} from '@apimes-cloud/relay-contract/control-messages'
import type WebSocket from 'ws'
import type { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type {
  CredentialReservation,
  RelayCredentialStore,
  RelayIdentity
} from '../credentials/credential-store.js'

/** Tells a desktop that knows share devices that it may declare them here. */
export function offerShareDevices(
  socket: WebSocket,
  capabilities: ReadonlySet<string> | undefined
): void {
  if (capabilities?.has(RELAY_HOST_CAPABILITY_SHARE_DEVICES)) {
    const offer: ShareDeviceOffer = { type: 'share-device-offer', v: 1 }
    socket.send(JSON.stringify(offer))
  }
}

export async function takeShareDeclaration(
  { socket, state }: { socket: WebSocket | null; state: string },
  store: RelayCredentialStore,
  identity: RelayIdentity,
  input: unknown
): Promise<void> {
  if (state !== 'active') {
    throw new Error('authorization_expired')
  }
  const request = ShareDeviceDeclareSchema.parse(input)
  await store.declareShareDevice(identity, request.relayDeviceId)
  const declared: ShareDeviceDeclared = { v: 1, reqId: request.reqId }
  socket?.send(JSON.stringify({ type: 'share-device-declared', ...declared }))
}

/** The official app, or a teammate's computer, which has no app to attest. */
export async function passesAppCheck(
  accounts: RelayAccountMeter | null | undefined,
  store: RelayCredentialStore,
  client: { reservation: CredentialReservation; appAttested?: boolean; appKey?: string }
): Promise<boolean> {
  if (client.appAttested === true) {
    return true
  }
  // Whatever names itself a phone still needs the app, declared or not.
  if (!accounts?.requireAppAttestation || client.appKey) {
    return false
  }
  return await store.isShareDevice(client.reservation, client.reservation.relayDeviceId)
}
