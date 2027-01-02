import { placementKey } from './placement-migration.js'
import type { RelayDatabase } from '../database/database.js'
import { RelayAssignmentStore } from '../assignment/assignment-store.js'
import { RelayStoreError } from '../credentials/relay-store-error.js'
import { FORWARDER_CELL_ID } from './forwarder-protocol.js'
import type { RelayRoute } from './relay-route.js'

type Identity = { userId: string; relayHostId: string }

/**
 * The assignments of a relay with a forwarder. A computer's row always names this relay, two epochs
 * on from its last one when it goes to the forwarder, which gets the epoch between. So coming back
 * is always the newer answer, even from a relay that lost the route file or predates it.
 */
export class SchedulerAssignments extends RelayAssignmentStore {
  private readonly turns = new Map<string, Promise<unknown>>()

  constructor(
    private readonly rows: RelayDatabase,
    private readonly route: RelayRoute | ReadonlyMap<string, RelayRoute>,
    ...rest: ConstructorParameters<typeof RelayAssignmentStore> extends [unknown, ...infer Rest]
      ? Rest
      : never
  ) {
    super(rows, ...rest)
  }

  private routes() {
    return 'place' in this.route ? [this.route] : [...this.route.values()]
  }
  private owner(host: Identity) {
    return this.routes().find((r) => r.isPlaced(host))
  }
  override async assign(
    ...args: Parameters<RelayAssignmentStore['assign']>
  ): ReturnType<RelayAssignmentStore['assign']> {
    return await this.inTurn(placementKey(args[0]), async () => {
      const own = await super.assign(...args)
      // Only the computer's own question moves it; a phone's is answered as things stand.
      if (!args[4]?.hostRequested) {
        return this.seen(own)
      }
      let epoch = own.assignmentEpoch
      const route =
        'place' in this.route
          ? this.route
          : (this.owner(own) ?? this.routes().find((r) => r.coversUser(own.userId)))
      await route?.place(own, async () => {
        epoch = await this.advance(own)
      })
      return this.seen({ ...own, assignmentEpoch: epoch })
    })
  }

  override async resolve(
    ...args: Parameters<RelayAssignmentStore['resolve']>
  ): ReturnType<RelayAssignmentStore['resolve']> {
    return await this.inTurn(placementKey(args[0]), async () => {
      const own = await super.resolve(...args)
      return own && this.seen(own)
    })
  }

  override async verifyCellAssignment(
    input: Parameters<RelayAssignmentStore['verifyCellAssignment']>[0]
  ): Promise<boolean> {
    return !this.owner(input) && (await super.verifyCellAssignment(input))
  }

  async verifyForwarded(identity: Identity, assignmentEpoch: number, source?: RelayRoute): Promise<boolean> {
    return this.inTurn(placementKey(identity), async () => {
      const route = this.owner(identity)
      if (!route || (source && route !== source) || (await this.epochOf(identity)) !== assignmentEpoch + 1) {
        return false
      }
      return route.recordVerifiedControl(identity)
    })
  }

  async epochOf({ userId, relayHostId }: Identity): Promise<number> {
    const rows = await this.rows.query(
      `SELECT assignment_epoch FROM relay_assignments WHERE user_id = ? AND relay_host_id = ?`,
      [userId, relayHostId]
    )
    return Number(rows[0]?.assignment_epoch ?? 0)
  }

  /** One computer's answers, one at a time: reading its epoch and moving it are separate steps. */
  private async inTurn<T>(relayHostId: string, answer: () => Promise<T>): Promise<T> {
    const before = this.turns.get(relayHostId)
    const turn = (async () => {
      await before?.catch(() => {})
      return await answer()
    })()
    this.turns.set(relayHostId, turn)
    try {
      return await turn
    } finally {
      if (this.turns.get(relayHostId) === turn) {
        this.turns.delete(relayHostId)
      }
    }
  }

  private async advance({ userId, relayHostId }: Identity): Promise<number> {
    const rows = await this.rows.query(
      `UPDATE relay_assignments SET assignment_epoch = assignment_epoch + 2
       WHERE user_id = ? AND relay_host_id = ? RETURNING assignment_epoch`,
      [userId, relayHostId]
    )
    if (!rows[0]) {
      throw new RelayStoreError('assignment_not_found')
    }
    return Number(rows[0].assignment_epoch)
  }

  private seen<T extends Identity & { cellId: string; cellUrl: string; assignmentEpoch: number }>(own: T): T {
    const route = this.owner(own)
    return route
      ? {
          ...own,
          cellId: route.node?.id ?? FORWARDER_CELL_ID,
          cellUrl: route.forwarderUrl,
          assignmentEpoch: own.assignmentEpoch - 1
        }
      : own
  }
}
