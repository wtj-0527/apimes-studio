import type { DatabaseSync } from 'node:sqlite'

export function writer(db: DatabaseSync, boot: string, now: number, claim: boolean) {
  const prior = db.prepare("SELECT value FROM peer_notes WHERE name='writer'").get()
  if (prior) {
    const [owner, until] = String(prior.value).split(':')
    if (owner === boot && Number(until) > now && (!claim || Number(until) > now + 30000)) {
      return true
    }
    if (owner !== boot && Number(until) > now) {
      return false
    }
  }
  if (!claim) {
    return false
  }
  db.prepare("INSERT OR REPLACE INTO peer_notes VALUES('writer',?)").run(`${boot}:${now + 45000}`)
  return true
}
