// The account's other computers, both ways: which can be opened from here, and which may open this one.
import type {
  ComputerOpenAnswer,
  ListedComputer,
  PendingComputerAsk
} from '../../../shared/connector-computer-contract'
import { reinstalledAs } from '../../../shared/apimes/same-computer'
import type {
  DesktopCommand,
  DesktopInvite,
  OtherComputer,
  RemovedComputer
} from '../../../shared/apimes/desktop-remote'
import { getPreferredPairingOffer } from '../../../shared/remote-runtime/host-catalog/runtime-environments'
import { readableName } from '../../connector-cloud/connector-places'
import { getActiveCloudCapabilities } from '../../orca-profiles/cloud-auth/active-team-capabilities'
import type { DesktopApi, Grant } from './desktop-api'
import { desktopLinks } from './desktop-links'
import { savedComputers, usesAccount } from './desktop-saved-computer'
import { withAllowed, withRemoved } from './removed-computers'
import { askForCode, listAccountComputers } from './same-account-asker'
import { SameAccountHost } from './same-account-host'

const LEARN_AGAIN_MS = 60_000

type Reservation = { deviceKey: string; mark?: string; allowed: () => boolean }
type Session = {
  api: DesktopApi
  publicKey: () => string | null
  computerName: () => Promise<string>
  online: (environmentId: string) => boolean
  reserve: (reservation: Reservation) => Promise<DesktopInvite | undefined>
}
type OpenCommand = Extract<DesktopCommand, { action: 'open' }>
export type OpenedComputer = { code: string; publicKey: string; replaces?: string }

export class SameAccountComputers {
  private readonly host: SameAccountHost
  private readonly opening = new Map<string, AbortController>()
  private marks = new Map<string, string>()
  private learnedAt = -Infinity

  constructor(private session: Session) {
    this.host = new SameAccountHost({
      api: session.api,
      publicKey: session.publicKey,
      allowsDirect: () => desktopLinks.allowsDirect?.() ?? false,
      startsTrial: () => getActiveCloudCapabilities()?.desktopTrial === true,
      learnMarks: async () => {
        if (performance.now() - this.learnedAt >= LEARN_AGAIN_MS) {
          await this.unsaved()
        }
      },
      reserve: session.reserve
    })
  }

  answer(ask: PendingComputerAsk): Promise<ComputerOpenAnswer | 'later' | null> {
    return this.host.answer(ask)
  }

  mark(deviceKey: string): string | undefined {
    return this.marks.get(deviceKey)
  }

  /** Those not saved here yet; undefined where computers can't open each other. */
  async others(): Promise<OtherComputer[] | undefined> {
    const rows = await this.unsaved()
    if (!rows) {
      throw new Error('network')
    }
    return rows === 'off'
      ? undefined
      : rows.map(({ computer, replaces }) => ({
          id: computer.computerId,
          name: readableName(computer.name),
          platform: computer.platform,
          online: computer.online,
          ...(computer.opensToComputers ? {} : { outdated: true as const }),
          ...(replaces ? { replaces } : {})
        }))
  }

  /** The code another computer gave this one, read from it just now. */
  async open({ computerId, trial, token }: OpenCommand): Promise<OpenedComputer> {
    const call = desktopLinks.callComputers
    if (!call || !token || this.opening.has(token)) {
      throw new Error('forbidden')
    }
    const attempt = new AbortController()
    this.opening.set(token, attempt)
    try {
      const rows = await this.unsaved()
      if (!rows || rows === 'off') {
        throw new Error('network')
      }
      const row = rows.find(({ computer }) => computer.computerId === computerId)
      if (!row?.computer.online) {
        throw new Error('peer_offline')
      }
      if (!row.computer.opensToComputers) {
        throw new Error('computer_outdated')
      }
      const mark = await desktopLinks.installMark?.()
      const own = {
        name: await this.session.computerName(),
        trial: trial === true,
        ...(mark ? { mark } : {})
      }
      const code = await askForCode(this.session.api, call, row.computer, own, attempt.signal)
      if (attempt.signal.aborted) {
        throw new Error('forbidden')
      }
      return { code, publicKey: row.computer.publicKey, replaces: row.replaces }
    } finally {
      this.opening.delete(token)
    }
  }

  cancel(token: string): void {
    this.opening.get(token)?.abort()
  }

  stop(): void {
    this.opening.forEach((attempt) => attempt.abort())
  }

  removed(): RemovedComputer[] | undefined {
    const rows = this.session.api.local.removed?.flatMap(({ deviceKey, name, state }) =>
      state === 'allowed'
        ? []
        : [{ id: deviceKey, name, ...(state === 'unsure' ? { unsure: true as const } : {}) }]
    )
    return rows?.length ? rows : undefined
  }

  /** The user removed `grant` here, so its computer stays out until allowed again. */
  keepOut({ deviceKey, mark = this.mark(deviceKey), name }: Grant): void {
    const { local } = this.session.api
    local.removed = withRemoved(local.removed ?? [], {
      deviceKey,
      ...(mark ? { mark } : {}),
      name: readableName(name)
    })
  }

  async allow(deviceKey: string): Promise<void> {
    const { api } = this.session
    const entry = api.local.removed?.find((one) => one.deviceKey === deviceKey)
    const next = entry && withAllowed(api.local.removed ?? [], entry)
    if (next) {
      api.local.removed = next
      await api.save()
    }
  }

  private async unsaved(): Promise<
    { computer: ListedComputer; replaces?: string }[] | 'off' | null
  > {
    const listed = await this.listed()
    if (!listed || listed === 'off') {
      return listed
    }
    const { api, publicKey } = this.session
    const saved = (await savedComputers()).map((environment) => {
      const { publicKeyB64 } = getPreferredPairingOffer(environment)
      // Whether an access link's computer is on isn't known here, so none is taken for a wiped one.
      const installMark = usesAccount(environment) ? api.local.marks?.[publicKeyB64] : undefined
      return { id: environment.id, publicKeyB64, installMark }
    })
    await this.keepMarks(listed, new Set(saved.map((one) => one.publicKeyB64)))
    const own = publicKey()
    return listed
      .filter(
        (computer) =>
          computer.publicKey !== own &&
          !saved.some((one) => one.publicKeyB64 === computer.publicKey)
      )
      .map((computer) => ({
        computer,
        replaces: reinstalledAs(computer, saved, (one) => this.session.online(one.id))?.id
      }))
  }

  private async listed(): Promise<ListedComputer[] | 'off' | null> {
    const call = desktopLinks.callComputers
    const listed = call ? await listAccountComputers(call) : 'off'
    if (listed) {
      this.learnedAt = performance.now()
    }
    if (listed && listed !== 'off') {
      this.marks = new Map(
        listed.flatMap(({ deviceKey, installMark }) =>
          deviceKey && installMark ? [[deviceKey, installMark]] : []
        )
      )
    }
    return listed
  }

  /** Written down while known: a computer whose data was wiped is listed under its new key only. */
  private async keepMarks(listed: readonly ListedComputer[], saved: ReadonlySet<string>) {
    const { api } = this.session
    const { local } = api
    let changed = false
    for (const { publicKey, installMark } of listed) {
      if (installMark && saved.has(publicKey) && local.marks?.[publicKey] !== installMark) {
        local.marks = { ...local.marks, [publicKey]: installMark }
        changed = true
      }
    }
    for (const one of [...local.grants.filter((g) => !g.environmentId), ...(local.removed ?? [])]) {
      const mark = this.marks.get(one.deviceKey)
      if (mark && !one.mark) {
        one.mark = mark
        changed = true
      }
    }
    if (changed) {
      await api.save()
    }
  }
}
