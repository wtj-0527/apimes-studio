// APIMes fork layer (docs/apimes/FORK.md): whether Studio holds an APIMes key, for the chat's sign-in
// notice and the model picker's empty list. Signed in, a missing model is a plan to buy, not a
// sign-in to repeat.
import { useEffect, useState } from 'react'

/** Whether APIMes holds an APIMes key; null until the first read answers. */
export function useApimesConnected(): boolean | null {
  const [connected, setConnected] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void window.api.apimes.getStatus().then(
      (status) => live && setConnected(status.connected),
      () => live && setConnected(false)
    )
    return () => {
      live = false
    }
  }, [])
  return connected
}
