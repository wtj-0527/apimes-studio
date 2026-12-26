import { DressedBotMascotTile } from '../bots/avatars/BotMascotBitmapTile'
import { BotAvatarTileFrame } from '../bots/avatars/BotAvatarTileFrame'
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { ArrowUp, ChevronDown, ExternalLink, Minus, Check } from 'lucide-react'
import { PetReply } from './PetReply'
import {
  DEFAULT_NATIVE_CHAT_FONT_SIZE,
  DEFAULT_NATIVE_CHAT_LINE_HEIGHT
} from '../../../../shared/native-chat/settings/native-chat-appearance-settings'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  CHAT_PADDING,
  type ChatRow,
  submitKey,
  type ChatData,
  type PetChatBridge
} from '../../../../shared/pets/pet-chat'

const appearance: CSSProperties & Record<`--${string}`, string> = {
  '--chat-font-size': `${DEFAULT_NATIVE_CHAT_FONT_SIZE}px`,
  '--chat-ui-font-size': '0.875rem',
  '--chat-line-height': `${Math.round(DEFAULT_NATIVE_CHAT_FONT_SIZE * DEFAULT_NATIVE_CHAT_LINE_HEIGHT)}px`
}

function PetAvatar({ row }: { row: ChatRow }) {
  return row.mascot ? (
    <DressedBotMascotTile {...row.mascot} color={row.mascot.color} className="size-6 rounded-md" />
  ) : (
    <BotAvatarTileFrame src={row.avatarSrc ?? null} fallback={row.avatar} />
  )
}

type Draft = { text: string; errorKey?: string }
type PetChatProps = {
  data: ChatData
  bridge: PetChatBridge
  openingId: number
  row?: ChatRow
  otherWaiting: boolean
  choose: (key: string) => void
}
export function PetChat({ data, bridge, openingId, row, otherWaiting, choose }: PetChatProps) {
  const { labels: l, rows } = data
  const [listOpening, toggle] = useState<number>()
  const list = listOpening === openingId && rows.length > 1
  const [drafts, setDrafts] = useState<Record<string, Draft>>(data.memory?.drafts ?? {})
  const key = row?.paneKey ?? ''
  useLayoutEffect(() => {
    bridge.remember({ drafts })
  }, [bridge, drafts])
  const [sending, setSending] = useState(false)
  const lock = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const scroll = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  useLayoutEffect(() => {
    if (!data.offline) {
      bridge.action('watch', key)
    }
  }, [bridge, key, data.offline, openingId])
  const draft = drafts[key] ?? { text: '' }
  const error = data.offline ? 'unavailable' : draft.errorKey
  const text = row?.text
  const open = () => bridge.action('open', key)
  function update(next: Draft) {
    setDrafts((prev) => ({ ...prev, [key]: next }))
  }
  useLayoutEffect(() => {
    const element = root.current!
    const observer = new ResizeObserver(() => bridge.action('resize', element.offsetHeight))
    observer.observe(element)
    return () => observer.disconnect()
  }, [bridge])
  useLayoutEffect(() => {
    follow.current = true
  }, [key, list])
  useLayoutEffect(() => {
    const el = scroll.current
    if (el && !list && follow.current) {
      el.scrollTop = el.scrollHeight
    }
  }, [key, text, list])
  async function send() {
    if (data.offline || lock.current || !row?.writable || !draft.text.trim()) {
      return
    }
    if (/^\s*[/@]/.test(draft.text)) {
      update({ ...draft, errorKey: 'special' })
      return
    }
    lock.current = true
    setSending(true)
    try {
      const result = await bridge.send({ paneKey: key, text: draft.text })
      if (result === 'sent') {
        update({ text: '' })
      } else {
        update({ ...draft, errorKey: result })
      }
    } catch {
      update({ ...draft, errorKey: 'unavailable' })
    }
    lock.current = false
    setSending(false)
  }
  const status = row?.waiting ? l.waiting : row?.working ? l.busy : l.ready
  return (
    <div ref={root} style={{ padding: CHAT_PADDING }}>
      <section
        style={data.typography ?? appearance}
        data-native-chat-scheme={data.dark ? 'dark' : 'light'}
        className="native-chat-appearance flex max-h-[420px] flex-col overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xs"
      >
        <header className="flex items-center gap-1 border-b px-2 py-2">
          {row?.avatar && <PetAvatar row={row} />}
          <div className="min-w-0 flex-1">
            {rows.length < 2 ? (
              <div className="truncate px-2.5 text-sm font-medium">{row?.title || l.title}</div>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                className="max-w-full justify-start"
                aria-expanded={list}
                onClick={() => toggle(list ? undefined : openingId)}
              >
                <span className="truncate">{row?.title || l.title}</span>
                {otherWaiting && (
                  <span
                    role="img"
                    aria-label={l.waiting}
                    className="size-1.5 shrink-0 rounded-full bg-unread"
                  />
                )}
                <ChevronDown className="size-3.5" />
              </Button>
            )}
            {(!row?.working || row.waiting || text?.trim() || list) && (
              <div className="pl-2.5 text-xs text-muted-foreground">{status}</div>
            )}
          </div>
          <Button
            variant="ghost"
            size="icon-toolbar"
            disabled={data.offline || !row}
            aria-label={l.open}
            onClick={open}
          >
            <ExternalLink />
          </Button>
          <Button
            variant="ghost"
            size="icon-toolbar"
            aria-label={l.close}
            onClick={() => bridge.action('close')}
          >
            <Minus />
          </Button>
        </header>
        <div
          ref={scroll}
          onScroll={(event) => {
            const el = event.currentTarget
            follow.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 8
          }}
          className="scrollbar-sleek min-h-0 overflow-y-auto px-4 py-3 text-sm select-text"
        >
          {list ? (
            rows.map((r) => (
              <Button
                key={r.paneKey}
                variant="ghost"
                size="menu"
                className="w-full justify-start"
                onClick={() => {
                  choose(r.paneKey)
                  toggle(undefined)
                }}
              >
                {r.avatar && <PetAvatar row={r} />}
                <span className="min-w-0 flex-1 truncate text-left">{r.title || l.title}</span>
                {r.waiting && <span className="text-xs text-muted-foreground">{l.waiting}</span>}
                {r.paneKey === key && <Check />}
              </Button>
            ))
          ) : row?.waiting ? (
            <div className="space-y-2">
              <p>{l.needs}</p>
              <Button variant="secondary" size="sm" onClick={open}>
                {l.open}
              </Button>
            </div>
          ) : text?.trim() ? (
            <PetReply text={text} paneKey={key} bridge={bridge} image={l.image} file={l.file} />
          ) : (
            <p className="text-muted-foreground">{row?.working ? l.busy : l.empty}</p>
          )}
        </div>
        {!list && row?.writable && (
          <footer className="space-y-1.5 border-t p-3">
            <div className="flex items-end gap-2 [--text-base:var(--text-sm)]">
              <Textarea
                rows={1}
                maxLength={32000}
                className="field-sizing-content max-h-[calc(4lh+1rem+2px)] min-h-0 resize-none"
                placeholder={l.placeholder}
                aria-label={l.placeholder}
                readOnly={sending}
                value={draft.text}
                onChange={(e) => {
                  update({ text: e.target.value })
                }}
                onPaste={(e) => {
                  if (e.clipboardData.files.length) {
                    e.preventDefault()
                    update({ ...draft, errorKey: 'attachment' })
                  }
                }}
                onKeyDown={(e) => {
                  if (submitKey(e.nativeEvent)) {
                    e.preventDefault()
                    void send()
                  }
                }}
              />
              <Button
                size="icon-sm"
                variant="composer-primary"
                className="mb-0.5"
                aria-label={l.send}
                disabled={data.offline || sending || !draft.text.trim()}
                onClick={() => void send()}
              >
                <ArrowUp />
              </Button>
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive">
                {l[error]}
              </p>
            )}
          </footer>
        )}
      </section>
    </div>
  )
}
