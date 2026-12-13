import { requireOptionalNativeModule } from 'expo-modules-core'

// APIMes fork layer: proves to APIMes that this is the official APIMes Studio app on a genuine device
// (src/app-attestation/). iOS: App Attest (DeviceCheck); Android: hardware key attestation.

export type ApimesIosAttestation = {
  /** Base64 App Attest key id (SHA-256 of the Secure Enclave public key). */
  keyId: string
  /** Base64 CBOR attestation object from Apple. */
  attestation: string
}

export type ApimesAppAttestationModule = {
  /** False where the platform cannot attest (simulators, old iOS, Android without a keystore). */
  isSupported(): boolean
  /** iOS: generates a fresh App Attest key and has Apple attest it with SHA-256(challenge). */
  attestIos?(challenge: string): Promise<ApimesIosAttestation>
  /** Android: a fresh hardware key's attestation chain (base64 DER, leaf first) for challenge. */
  attestAndroid?(challenge: string): Promise<string[]>
  /** Android: a hash of ANDROID_ID, the same across reinstalls; null where there is none. Absent
   *  in binaries built before it existed. */
  stableInstallId?(): string | null
}

/** Null on the web and in a binary built before the module existed. */
export const ApimesAppAttestation =
  requireOptionalNativeModule<ApimesAppAttestationModule>('ApimesAppAttestation')
