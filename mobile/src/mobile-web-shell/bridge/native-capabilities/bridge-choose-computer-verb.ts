import * as z from 'zod'

// The shell lists the phone's paired computers and opens the one picked; the page never sees the list.
// An older shell refuses the verb, so the page offers no switcher, as before.
export const BRIDGE_CHOOSE_COMPUTER_VERB = 'native.computers.choose'

export const chooseComputerParamsSchema = z.strictObject({})

export const chooseComputerResultSchema = z.strictObject({
  /** Another computer was picked; the shell is opening it. */
  switched: z.boolean()
})

/** The verb table's row for native.computers.choose. */
export const CHOOSE_COMPUTER_VERB_ROW = {
  params: chooseComputerParamsSchema,
  result: chooseComputerResultSchema
}
