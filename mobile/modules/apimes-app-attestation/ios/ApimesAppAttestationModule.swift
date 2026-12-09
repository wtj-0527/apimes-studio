import CryptoKit
import DeviceCheck
import ExpoModulesCore

// App Attest: a new Secure Enclave key per attestation (the server issues a day-long app token
// for it), attested by Apple with SHA-256(challenge) as the client data hash.
public class ApimesAppAttestationModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ApimesAppAttestation")

    Function("isSupported") { () -> Bool in
      DCAppAttestService.shared.isSupported
    }

    AsyncFunction("attestIos") { (challenge: String, promise: Promise) in
      let service = DCAppAttestService.shared
      guard service.isSupported else {
        promise.reject("ERR_APP_ATTEST_UNSUPPORTED", "App Attest is not supported on this device")
        return
      }
      service.generateKey { keyId, error in
        guard let keyId = keyId, error == nil else {
          promise.reject("ERR_APP_ATTEST_KEY", error?.localizedDescription ?? "key generation failed")
          return
        }
        let clientDataHash = Data(SHA256.hash(data: Data(challenge.utf8)))
        service.attestKey(keyId, clientDataHash: clientDataHash) { attestation, error in
          guard let attestation = attestation, error == nil else {
            promise.reject("ERR_APP_ATTEST", error?.localizedDescription ?? "attestation failed")
            return
          }
          promise.resolve(["keyId": keyId, "attestation": attestation.base64EncodedString()])
        }
      }
    }
  }
}
