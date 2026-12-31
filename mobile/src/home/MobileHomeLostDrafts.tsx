import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ScrollView, View, type HostInstance } from 'react-native'
import { MobileBotTextButton } from '../bots/core/MobileBotTextButton'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { TransientToast, useTransientToast } from '../components/feedback/TransientToast'
import { Copy, Ellipsis, Trash2, X } from '../components/icons/app-icons'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import { NavBarButton } from '../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../components/nav-bar/PullDownMenu'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { ConfirmContent } from '../components/sheets/ConfirmModal'
import { processDeviceStore } from '../device-store/device-store'
import {
  findLostDrafts,
  type FormerWorkspace,
  type LostDraft,
  type LostDrafts
} from '../drafts/lost-drafts'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { seenWorkspaces, subscribeSeenWorkspaces } from '../host-screen/catalog/seen-workspaces'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useClipboardWriter } from '../platform/clipboard/clipboard'
import { SettingsNote, SettingsSection } from '../settings/settings-screen-frame'
import { dismissDamage, splitDamage, useDismissedDamage } from './dismissed-draft-damage'
import { layout, spacing } from '../theme/mobile-theme'
import type { ConnectionState } from '../transport/connection/connection-state'

type Props = {
  hosts: readonly HostCatalogEntry[]
  states: Readonly<Record<string, ConnectionState>>
}

type Asked = Pick<HostCatalogEntry, 'id' | 'mergedFrom' | 'formerWorkspaces'> & {
  seen: FormerWorkspace[]
}
/** The drafts kept for one computer, by the name it has here. */
export type ComputerDrafts = { id: string; name: string; drafts: readonly LostDraft[] }

function useLostDrafts({ hosts, states }: Props) {
  const [found, setFound] = useState<Readonly<Record<string, LostDrafts>>>({})
  // The computers whose last read failed.
  const [failed, setFailed] = useState<readonly string[]>([])
  const [round, setRound] = useState({ count: 0, isRetry: false })
  // Those that still didn't open when they were asked for again.
  const [retried, setRetried] = useState<ReadonlySet<string>>(new Set())
  const dismissed = useDismissedDamage()
  const queryClient = useQueryClient()
  // By value: the catalog changes far more often than what was merged. A new state or workspace reads again.
  const wanted = useSyncExternalStore(
    (onChange) => subscribeSeenWorkspaces(queryClient, onChange),
    () =>
      JSON.stringify(
        hosts.flatMap(({ id, mergedFrom, formerWorkspaces, merging }) =>
          mergedFrom
            ? [
                {
                  id,
                  mergedFrom,
                  formerWorkspaces,
                  merging,
                  state: states[id],
                  seen: seenWorkspaces(queryClient, id)
                }
              ]
            : []
        )
      )
  )
  useEffect(() => {
    let isStale = false
    const asked: Asked[] = JSON.parse(wanted)
    for (const host of asked) {
      const store = processDeviceStore()
      const settle = (hasFailed: boolean) =>
        setFailed((all) => [...all.filter((id) => id !== host.id), ...(hasFailed ? [host.id] : [])])
      // Opened again first, as a store that was locked stays so until it is.
      void store
        .open()
        .then(() => findLostDrafts(store, host, host.seen))
        .then(
          (drafts) => {
            if (!isStale) {
              setFound((all) => ({ ...all, [host.id]: drafts }))
              if (round.isRetry) {
                setRetried((all) => new Set([...all, ...drafts.unopened]))
              }
              settle(false)
            }
          },
          () => {
            if (!isStale) {
              settle(true)
            }
          }
        )
    }
    return () => {
      isStale = true
    }
  }, [wanted, round])
  const computers = useMemo(
    () =>
      hosts.flatMap(({ id, name }): ComputerDrafts[] =>
        found[id]?.drafts.length ? [{ id, name, drafts: found[id].drafts }] : []
      ),
    [found, hosts]
  )
  const merged = hosts.flatMap(({ id, mergedFrom }) => (mergedFrom && found[id]) || [])
  const unopened = merged.flatMap((drafts) => drafts.unopened)
  const { damaged, retryable } = splitDamage(
    merged.flatMap((drafts) => drafts.damaged),
    unopened,
    retried,
    dismissed
  )
  return {
    computers,
    hasFailed: hosts.some(({ id, mergedFrom }) => mergedFrom && failed.includes(id)),
    isPartial: retryable.length > 0 || merged.some((drafts) => drafts.hasFailed),
    damaged,
    reload: (isRetry = false) => setRound(({ count }) => ({ count: count + 1, isRetry }))
  }
}

function attachmentsText(count: number, t: ReturnType<typeof useMobileTranslation>): string {
  if (count === 0) {
    return ''
  }
  return count === 1
    ? t('home.lostDrafts.attachments_one', '{{count}} attachment', { count })
    : t('home.lostDrafts.attachments_other', '{{count}} attachments', { count })
}

const titleOf = (draft: LostDraft, t: ReturnType<typeof useMobileTranslation>) =>
  draft.title || t('home.lostDrafts.untitled', 'Draft')

const SHOWN_CHARACTERS = 120

/** How a text begins, on one line. */
function shortened(text: string): string {
  const line = text.trim().replace(/\s+/g, ' ')
  const start = Array.from(line.slice(0, SHOWN_CHARACTERS * 2))
    .slice(0, SHOWN_CHARACTERS)
    .join('')
  return start.length < line.length ? `${start}…` : line
}

function LostDraftRow({
  draft,
  onCopy,
  onDelete
}: {
  draft: LostDraft
  onCopy: () => void
  onDelete: () => void
}) {
  const t = useMobileTranslation()
  const anchor = useRef<HostInstance>(null)
  const [menu, setMenu] = useState(false)
  const [open, setOpen] = useState(false)
  const { attachments } = draft
  const title = titleOf(draft, t)
  const text = [draft.text, attachmentsText(attachments, t)].filter(Boolean).join('\n')
  return (
    <>
      <ListRow
        title={title}
        subtitle={text}
        subtitleLines={open ? 0 : 3}
        expanded={open}
        onPress={() => setOpen(!open)}
        accessory={
          <NavBarButton
            ref={anchor}
            icon={Ellipsis}
            accessibilityLabel={t(
              'home.lostDrafts.actions',
              'Actions for the draft from {{name}}',
              {
                name: title
              }
            )}
            onPress={() => setMenu(true)}
          />
        }
      />
      <PullDownMenu
        visible={menu}
        anchorRef={anchor}
        onClose={() => setMenu(false)}
        groups={[
          [
            ...(draft.text
              ? [{ id: 'copy', label: t('common.copy', 'Copy'), icon: Copy, onPress: onCopy }]
              : []),
            {
              id: 'delete',
              label: t('common.delete', 'Delete'),
              icon: Trash2,
              destructive: true,
              closeBeforePress: true,
              onPress: onDelete
            }
          ]
        ]}
      />
    </>
  )
}

/** The list itself, inside its sheet. */
export function LostDraftsContent({
  computers,
  onChanged,
  onClose
}: {
  computers: readonly ComputerDrafts[]
  onChanged: () => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const { message, showToast } = useTransientToast()
  const [deleting, setDeleting] = useState<{ draft: LostDraft; computer: string } | null>(null)
  // One computer needs no telling.
  const nameShown = (name: string) => (computers.length > 1 ? name : '')
  if (deleting) {
    const { draft, computer } = deleting
    return (
      <ConfirmContent
        title={t('home.lostDrafts.deleteTitle', 'Delete this draft?')}
        message={[
          [computer, titleOf(draft, t)].filter(Boolean).join(' · '),
          draft.text ? shortened(draft.text) : attachmentsText(draft.attachments, t),
          t('home.lostDrafts.deleteMessage', 'It can’t be brought back.')
        ]}
        confirmLabel={t('common.delete', 'Delete')}
        destructive
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          void draft
            .remove()
            .catch(() => 'failed' as const)
            .then((end) => {
              if (end === 'changed') {
                showToast(
                  t(
                    'home.lostDrafts.changed',
                    'This draft has changed, so it was kept. Check it before you delete it.'
                  )
                )
              } else if (end === 'failed') {
                showToast(t('home.lostDrafts.deleteFailed', 'Couldn’t delete the draft'))
              }
              onChanged()
            })
        }
      />
    )
  }
  return (
    <>
      <SheetHeader title={t('home.lostDrafts.title', 'Drafts')} onClose={onClose} />
      <ScrollView
        contentContainerStyle={{ paddingHorizontal: layout.screenInset, paddingBottom: spacing.lg }}
      >
        {computers.map(({ id, name, drafts }, at) => (
          <SettingsSection key={id} first={at === 0} title={nameShown(name) || undefined}>
            {drafts.map((draft) => (
              <LostDraftRow
                key={draft.id}
                draft={draft}
                onCopy={() =>
                  void clipboard.writeText(draft.text).then(
                    () => showToast(t('common.copied', 'Copied')),
                    () => showToast(t('home.lostDrafts.copyFailed', 'Couldn’t copy the draft'))
                  )
                }
                onDelete={() => setDeleting({ draft, computer: nameShown(name) })}
              />
            ))}
          </SettingsSection>
        ))}
        <SettingsNote>
          {t(
            'home.lostDrafts.note',
            'These are from old entries you merged. Some saved before the app was updated may be missing. Before you remove a computer, copy the text you need. Attachments can’t be copied here.'
          )}
        </SettingsNote>
      </ScrollView>
      <TransientToast message={message} bottomInset={0} />
    </>
  )
}

export function LostDraftsNotice({ count, onOpen }: { count: number; onOpen: () => void }) {
  const t = useMobileTranslation()
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <ListGroup>
        <ListRow
          title={
            count === 1
              ? t('home.lostDrafts.notice_one', '{{count}} draft from a merged computer', { count })
              : t('home.lostDrafts.notice_other', '{{count}} drafts from a merged computer', {
                  count
                })
          }
          wrapTitle
          navigates
          onPress={onOpen}
        />
      </ListGroup>
    </View>
  )
}

export function LostDraftsReadFailure({
  isPartial = false,
  onRetry
}: {
  isPartial?: boolean
  onRetry: () => void
}) {
  const t = useMobileTranslation()
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <ListGroup>
        <ListRow
          title={
            isPartial
              ? t('home.lostDrafts.someUnreadable', 'Some drafts of an old entry can’t be read')
              : t('home.lostDrafts.readFailed', 'Couldn’t read the drafts of an old entry')
          }
          wrapTitle
          accessory={<MobileBotTextButton label={t('common.retry', 'Retry')} onPress={onRetry} />}
        />
      </ListGroup>
    </View>
  )
}

/** Some are damaged for good, so there is nothing to try again. */
export function DamagedDraftsNotice({ onDismiss }: { onDismiss: () => void }) {
  const t = useMobileTranslation()
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <ListGroup>
        <ListRow
          title={t('home.lostDrafts.damaged', 'Some old drafts are damaged and can’t be read.')}
          wrapTitle
          accessory={
            <NavBarButton
              icon={X}
              accessibilityLabel={t(
                'components.hostRouteNoticeBanner.dismissNotice',
                'Dismiss notice'
              )}
              onPress={onDismiss}
            />
          }
        />
      </ListGroup>
    </View>
  )
}

/** The drafts of merged entries, until their person has dealt with them. */
export function MobileHomeLostDrafts(props: Props) {
  const { computers, hasFailed, isPartial, damaged, reload } = useLostDrafts(props)
  const [open, setOpen] = useState(false)
  const count = computers.reduce((sum, { drafts }) => sum + drafts.length, 0)
  const isShown = open && count > 0
  const show = () => {
    reload()
    setOpen(true)
  }
  return (
    <>
      {hasFailed || isPartial ? (
        <LostDraftsReadFailure isPartial={!hasFailed} onRetry={() => reload(true)} />
      ) : null}
      {damaged.length > 0 ? (
        <DamagedDraftsNotice onDismiss={() => void dismissDamage(damaged)} />
      ) : null}
      {count > 0 ? <LostDraftsNotice count={count} onOpen={show} /> : null}
      <BottomDrawer visible={isShown} onClose={() => setOpen(false)}>
        <LostDraftsContent
          computers={computers}
          onChanged={reload}
          onClose={() => setOpen(false)}
        />
      </BottomDrawer>
    </>
  )
}
