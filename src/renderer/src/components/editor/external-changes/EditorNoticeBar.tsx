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
      className="border-b border-status-warning-border bg-status-warning-background px-4 py-2 text-xs"
    >
      <div className="flex flex-wrap items-center gap-y-1.5">
        <div className="flex min-w-0 grow basis-80 items-center gap-2">
          <TriangleAlert className="size-3.5 shrink-0 text-status-warning-text" />
          {/* Wrap the warning so truncation cannot hide it. */}
          <span className="min-w-0 font-medium text-foreground">{message}</span>
        </div>
        <div className="flex flex-wrap items-center gap-1 pl-5.5">{actions}</div>
      </div>
      {children}
    </div>
  )
}
