/** An outage notice's words, clickable as its button is; the button is the one keyboards reach. */
export function NativeChatHostRetryText({
  children,
  onRetry
}: {
  children: React.ReactNode
  onRetry: () => void
}): React.JSX.Element {
  return (
    <button type="button" tabIndex={-1} className="cursor-pointer text-left" onClick={onRetry}>
      {children}
    </button>
  )
}
