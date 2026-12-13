// APIMes fork layer (docs/apimes/FORK.md): hands the chat's host setup to the composer's model picker,
// whose empty list offers the agent's own sign-in and APIMes's. A context of its own, so the
// composer's upstream notices keep reading NativeChatHostSetupContext exactly as before.
import { createContext, useContext } from 'react'
import type { NativeChatHostSetup } from './native-chat-host-setup'

export const ApimesModelPickerSetupContext = createContext<NativeChatHostSetup | null>(null)

export function useApimesModelPickerSetup(): NativeChatHostSetup | null {
  return useContext(ApimesModelPickerSetupContext)
}
