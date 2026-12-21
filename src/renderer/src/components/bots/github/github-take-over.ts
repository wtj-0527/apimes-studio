/** What a Take over box reads of an automation. */
type TakeOverRow = {
  automation: {
    on?: readonly { source: string; event: string; in?: readonly string[]; subject?: string }[]
    once?: unknown
  }
}

/** The bot's automations a Take over box stands for, and so deletes when unticked: that one GitHub
 *  event alone, anywhere the bot works. One with a filter, a place or other events is never one. */
export function takeOverAutomations<Row extends TakeOverRow>(
  rows: readonly Row[],
  event: string
): Row[] {
  return rows.filter(({ automation }) => {
    const [only, ...more] = automation.on ?? []
    return (
      more.length === 0 &&
      only?.source === 'github' &&
      only.event === event &&
      !automation.once &&
      !only.in?.length &&
      !only.subject
    )
  })
}
