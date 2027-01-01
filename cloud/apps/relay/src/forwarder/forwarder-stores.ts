import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import {
  INVITE_BUSY,
  RelayCredentialStore,
  type CredentialReservation,
  type RelayIdentity
} from '../credentials/credential-store.js'
import type { RelayDatabase } from '../database/database.js'
import type { AdmitAnswer } from './forwarder-protocol.js'
import type { ForwarderClient } from './forwarder-client.js'

/** Asks the scheduler everything the relay would read from or write to its credentials. */
export class ForwarderCredentials extends RelayCredentialStore {
  private readonly admitted = new Map<string, CredentialReservation>()

  constructor(
    database: RelayDatabase,
    now: (() => number) | undefined,
    private readonly client: ForwarderClient
  ) {
    super(database, now)
  }

  async admit(relayHostId: string, credential: string): Promise<AdmitAnswer> {
    const answer = await this.client.ask<'admit', AdmitAnswer>('admit', { relayHostId, credential })
    if (answer.kind === 'reserved') {
      this.admitted.set(`${relayHostId}\0${credential}`, answer.reservation)
    }
    return answer
  }

  /** The caller runs this right after `admit`, which already holds the reservation. */
  override async reserveCredential(
    relayHostId: string,
    token: string
  ): Promise<CredentialReservation | typeof INVITE_BUSY | null> {
    const key = `${relayHostId}\0${token}`
    const held = this.admitted.get(key)
    this.admitted.delete(key)
    return held ?? INVITE_BUSY
  }

  override readonly takesShareDevices = async (): Promise<boolean> => this.client.takesShareDevices
  override readonly isShareDevice = async (
    { userId, relayHostId }: RelayIdentity,
    relayDeviceId: string
  ): Promise<boolean> =>
    await this.client.ask('isShareDevice', { userId, relayHostId, relayDeviceId })
  override async declareShareDevice(identity: RelayIdentity, relayDeviceId: string): Promise<void> {
    await this.client.ask('declareShareDevice', { ...identity, relayDeviceId })
  }
  override async createInvite(
    identity: RelayIdentity,
    relayDeviceId: string
  ): ReturnType<RelayCredentialStore['createInvite']> {
    return await this.client.ask('createInvite', { ...identity, relayDeviceId })
  }
  override async recordConnectionBasis(
    input: Parameters<RelayCredentialStore['recordConnectionBasis']>[0]
  ): Promise<void> {
    await this.client.ask('recordBasis', input)
  }
  override async failReservation(reservation: CredentialReservation): Promise<void> {
    if (reservation.credentialKind === 'invite') {
      await this.client.ask('failReservation', reservation)
    }
  }
  override async recordDirectAuthorization(
    input: Parameters<RelayCredentialStore['recordDirectAuthorization']>[0]
  ): Promise<void> {
    await this.client.ask('recordDirect', input)
  }
  override async installCredential(
    input: Parameters<RelayCredentialStore['installCredential']>[0]
  ): ReturnType<RelayCredentialStore['installCredential']> {
    return await this.client.ask('install', input)
  }
  override async installStatus(
    input: Parameters<RelayCredentialStore['installStatus']>[0]
  ): ReturnType<RelayCredentialStore['installStatus']> {
    return await this.client.ask('installStatus', input)
  }
  override async confirmResume(
    input: Parameters<RelayCredentialStore['confirmResume']>[0]
  ): ReturnType<RelayCredentialStore['confirmResume']> {
    return await this.client.ask('confirmResume', input)
  }
  override async deactivateBasis(basisConnId: string): Promise<void> {
    await this.client.ask('deactivateBasis', { basisConnId })
  }
  override async revoke(identity: RelayIdentity, relayDeviceId: string): Promise<void> {
    await this.client.ask('revoke', { ...identity, relayDeviceId })
  }
}

/** The scheduler keeps the assignments; here there are no rows to hold activity on. */
export class ForwarderAssignments extends RelayAssignmentStore {
  constructor(
    database: RelayDatabase,
    private readonly client: ForwarderClient
  ) {
    super(database)
  }
  override async verifyCellAssignment(
    input: Parameters<RelayAssignmentStore['verifyCellAssignment']>[0]
  ): Promise<boolean> {
    const { userId, relayHostId, assignmentEpoch } = input
    return await this.client.ask('verify', { userId, relayHostId, assignmentEpoch })
  }
  override async releaseActivity(): Promise<boolean> {
    return false
  }
}
