import type { PhoneComputers, PhoneComputersState } from './phone-computers'

const SWITCHED_OFF: PhoneComputersState = { list: null, known: null, problem: 'off' }

/** The phone reads the account's computers and gives a page only those a person sees. */
export const phoneComputers: PhoneComputers = {
  getState: () => SWITCHED_OFF,
  subscribe: () => () => {},
  refresh: async () => {},
  find: async () => null,
  known: async () => null,
  open: async () => ({ status: 'failed' }),
  sameQuestion: async () => null,
  keepApart: async () => {},
  merge: async () => false,
  resumeMerges: async () => {},
  forgetRefused: async () => {},
  start: () => () => {}
}
