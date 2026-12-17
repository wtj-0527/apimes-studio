export const APIMES_DAEMON_PAIRING_REPAIR_FAILED_CODE = 'orcad_pairing_repair_failed'

export class OrcadManagedPairingRepairFailedError extends Error {
  readonly code = APIMES_DAEMON_PAIRING_REPAIR_FAILED_CODE
  constructor(reason: string) {
    super(
      `${APIMES_DAEMON_PAIRING_REPAIR_FAILED_CODE}: the APIMes Studio server on this host no longer accepts this ` +
        `computer, and APIMes Studio couldn't pair with it again over SSH: ${reason}. Nothing on the host ` +
        `was stopped; its terminals can't be verified until APIMes Studio pairs again. Connect again to retry.`
    )
    this.name = 'OrcadManagedPairingRepairFailedError'
  }
}
