import { TriangleAlert } from 'lucide-react'

/** A warning across the top of an editor, above its content; its actions wrap under the text when narrow. */
export function EditorNoticeBar({
  role,
  message,
  actions,
  children
}: {
  /** `status` for a state the user is causing; `alert` for one that arrives on its own. */
  role: 'alert' | 'status'
  message: string
  actions: React.ReactNode
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      role={role}
      className="@container/notice border-b border-status-warning-border bg-status-warning-background text-xs"
    >
      <div className="px-4 py-2 @max-[12rem]/notice:px-2">
        <div className="flex flex-wrap items-center gap-y-1.5">
          <div className="flex min-w-0 grow basis-80 items-center gap-2">
            <TriangleAlert className="size-3.5 shrink-0 text-status-warning-text @max-[12rem]/notice:hidden" />
            {/* Wrap the warning so truncation cannot hide it. */}
            <span className="min-w-0 font-medium wrap-break-word text-foreground">{message}</span>
          </div>
          {/* In a pane narrower than its button, the button's label wraps so it is never cut off. */}
          <div className="flex max-w-full min-w-0 flex-wrap items-center gap-1 pl-5.5 @max-[12rem]/notice:pl-0 @max-[12rem]/notice:[&>button]:h-auto @max-[12rem]/notice:[&>button]:min-h-6 @max-[12rem]/notice:[&>button]:max-w-full @max-[12rem]/notice:[&>button]:whitespace-normal">
            {actions}
          </div>
        </div>
        {children}
      </div>
    </div>
  )
}
