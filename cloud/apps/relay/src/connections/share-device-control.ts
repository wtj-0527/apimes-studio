import {
  RELAY_HOST_CAPABILITY_SHARE_DEVICES,
  ShareDeviceDeclareSchema,
  type ShareDeviceDeclared,
  type ShareDeviceOffer
} from '@apimes-cloud/relay-contract/control-messages'
import type WebSocket from 'ws'
import type { RelayAccountMeter } from '../accounts/relay-account-meter.js'
import type { RelayTokenClaims } from '../authentication/relay-token-verifier.js'
import type {
  CredentialReservation,
  RelayCredentialStore,
  RelayIdentity
} from '../credentials/credential-store.js'
import { RelayStoreError } from '../credentials/relay-store-error.js'

type Session = { socket: WebSocket | null; state: string; identity: RelayTokenClaims }
type Limits = { maxShareDevicesPerAccount?: number }
const isOn = (limits: Limits) => (limits.maxShareDevicesPerAccount ?? 0) > 0

/** Tells a desktop that knows share devices that it may declare them here. */
export async function offerShareDevices(
  { socket, identity }: Session,
  store: RelayCredentialStore,
  limits: Limits,
  capabilities: ReadonlySet<string> | undefined
): Promise<void> {
  const known = capabilities?.has(RELAY_HOST_CAPABILITY_SHARE_DEVICES)
  if (!socket || !known || !isOn(limits) || !identity.shareDevices) {
    return
  }
  // Not offered, the desktop asks again on its next connection.
  const ready = await store.takesShareDevices().catch(() => false)
  if (ready && socket.readyState === socket.OPEN) {
    const offer: ShareDeviceOffer = { type: 'share-device-offer', v: 1 }
    socket.send(JSON.stringify(offer))
  }
}

export async function takeShareDeclaration(
  { socket, state, identity: claims }: Session,
  store: RelayCredentialStore,
  limits: Limits,
  identity: RelayIdentity,
  input: unknown
): Promise<void> {
  if (state !== 'active') {
    throw new Error('authorization_expired')
  }
  const request = ShareDeviceDeclareSchema.parse(input)
  // The session's latest token: one renewed without the claim takes no more devices.
  if (!isOn(limits) || !claims.shareDevices) {
    throw new RelayStoreError('share_devices_unavailable')
  }
  await store.declareShareDevice(identity, request.relayDeviceId)
  const declared: ShareDeviceDeclared = { v: 1, reqId: request.reqId }
  socket?.send(JSON.stringify({ type: 'share-device-declared', ...declared }))
}

/** The official app, or a teammate's computer, which has no app to attest. */
export async function passesAppCheck(
  accounts: RelayAccountMeter | null | undefined,
  store: RelayCredentialStore,
  limits: Limits,
  client: { reservation: CredentialReservation; appAttested?: boolean; appKey?: string }
): Promise<boolean> {
  if (client.appAttested === true) {
    return true
  }
  // Whatever names itself a phone still needs the app, declared or not.
  if (!accounts?.requireAppAttestation || client.appKey || !isOn(limits)) {
    return false
  }
  return await store.isShareDevice(client.reservation, client.reservation.relayDeviceId)
}
