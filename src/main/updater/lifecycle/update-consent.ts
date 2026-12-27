import { randomUUID } from 'node:crypto'
import type { UpdateCardSnapshot } from '../../../shared/updater/update-card'

export type RestartTargets = { chats: string[]; terminals: (string | symbol)[] }
function coversTargets(approved: RestartTargets | null, current: RestartTargets | null): boolean {
  if (!current) {
    return !approved
  }
  if (!approved) {
    return !current.chats.length && !current.terminals.length
  }
  const chats = new Set(approved.chats)
  const terminals = new Set(approved.terminals)
  return (
    current.chats.every((id) => chats.has(id)) && current.terminals.every((id) => terminals.has(id))
  )
}

export class UpdateConsent {
  private preview?: { revision: string; key: string; targets: RestartTargets | null }
  private intent?: { version: string; targets: RestartTargets | null }
  private read: () => RestartTargets | null = () => null

  connect(read: () => RestartTargets | null): void {
    this.read = read
    this.cancel()
  }

  private targets(): RestartTargets | null {
    try {
      return this.read()
    } catch {
      return null
    }
  }
  // The opaque revision binds a click to this process, offer and exact set of interrupted tasks.
  describe(key: string, bindImpact: boolean): Pick<UpdateCardSnapshot, 'revision' | 'impact'> {
    const targets = this.targets()
    const old = this.preview
    if (
      !old ||
      old.key !== key ||
      (bindImpact &&
        (!coversTargets(old.targets, targets) ||
          !coversTargets(targets, old.targets) ||
          Boolean(targets) !== Boolean(old.targets)))
    ) {
      this.preview = { revision: randomUUID(), key, targets }
    }
    return {
      revision: this.preview!.revision,
      impact: targets ? { chats: targets.chats.length, terminals: targets.terminals.length } : null
    }
  }
  accept(revision: string, version?: string): void {
    if (this.preview?.revision !== revision) {
      throw new Error('update_changed')
    }
    if (version) {
      this.intent = { version, targets: this.preview.targets }
    }
    this.preview = undefined
  }
  cancel(): void {
    this.intent = undefined
    this.preview = undefined
  }
  pending(): boolean {
    return !!this.intent
  }
  permits(version: string): boolean {
    return this.intent?.version === version && coversTargets(this.intent.targets, this.targets())
  }
}
