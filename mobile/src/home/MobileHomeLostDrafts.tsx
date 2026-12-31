import { useEffect, useMemo, useRef, useState } from 'react'
import { ScrollView, View, type HostInstance } from 'react-native'
import { BottomDrawer } from '../components/bottom-drawer/BottomDrawer'
import { TransientToast, useTransientToast } from '../components/feedback/TransientToast'
import { Copy, Ellipsis, Trash2 } from '../components/icons/app-icons'
import { ListGroup, ListRow } from '../components/list/ListGroup'
import { NavBarButton } from '../components/nav-bar/NavBarButton'
import { PullDownMenu } from '../components/nav-bar/PullDownMenu'
import { SheetHeader } from '../components/nav-bar/SheetHeader'
import { ConfirmContent } from '../components/sheets/ConfirmModal'
import { processDeviceStore } from '../device-store/device-store'
import { findLostDrafts, type LostDraft } from '../drafts/lost-drafts'
import type { HostCatalogEntry } from '../host-catalog/host-profile'
import { useMobileTranslation } from '../i18n/use-mobile-translation'
import { useClipboardWriter } from '../platform/clipboard/clipboard'
import { SettingsNote, SettingsSection } from '../settings/settings-screen-frame'
import { layout, spacing } from '../theme/mobile-theme'
import type { ConnectionState } from '../transport/connection/connection-state'

type Props = {
  hosts: readonly HostCatalogEntry[]
  states: Readonly<Record<string, ConnectionState>>
}

function useLostDrafts({ hosts, states }: Props) {
  const [found, setFound] = useState<Readonly<Record<string, readonly LostDraft[]>>>({})
  const [round, setRound] = useState(0)
  // By value: the catalog changes far more often than what was merged. A new state reads again.
  const wanted = JSON.stringify(
    hosts.flatMap(({ id, mergedFrom, formerWorkspaces, merging }) =>
      mergedFrom ? [{ id, mergedFrom, formerWorkspaces, merging, state: states[id] }] : []
    )
  )
  useEffect(() => {
    let isStale = false
    const asked: Pick<HostCatalogEntry, 'id' | 'mergedFrom' | 'formerWorkspaces'>[] =
      JSON.parse(wanted)
    for (const host of asked) {
      findLostDrafts(processDeviceStore(), host)
        .then((drafts) => {
          if (!isStale) {
            setFound((all) => ({ ...all, [host.id]: drafts }))
          }
        })
        .catch(() => {})
    }
    return () => {
      isStale = true
    }
  }, [wanted, round])
  const drafts = useMemo(() => hosts.flatMap(({ id }) => found[id] ?? []), [found, hosts])
  return { drafts, reload: () => setRound((before) => before + 1) }
}

function attachmentsText(count: number, t: ReturnType<typeof useMobileTranslation>): string {
  if (count === 0) {
    return ''
  }
  return count === 1
    ? t('home.lostDrafts.attachments_one', '{{count}} attachment', { count })
    : t('home.lostDrafts.attachments_other', '{{count}} attachments', { count })
}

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
  const { title, attachments } = draft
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
  drafts,
  onChanged,
  onClose
}: {
  drafts: readonly LostDraft[]
  onChanged: () => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  const clipboard = useClipboardWriter()
  const { message, showToast } = useTransientToast()
  const [deleting, setDeleting] = useState<LostDraft | null>(null)
  if (deleting) {
    return (
      <ConfirmContent
        title={t('home.lostDrafts.deleteTitle', 'Delete this draft?')}
        message={[
          deleting.title,
          deleting.text ? shortened(deleting.text) : attachmentsText(deleting.attachments, t),
          t('home.lostDrafts.deleteMessage', 'It can’t be brought back.')
        ]}
        confirmLabel={t('common.delete', 'Delete')}
        destructive
        onCancel={() => setDeleting(null)}
        onConfirm={() =>
          void deleting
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
        <SettingsSection first>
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
              onDelete={() => setDeleting(draft)}
            />
          ))}
        </SettingsSection>
        <SettingsNote>
          {t(
            'home.lostDrafts.note',
            'These are from an old entry you merged into this computer. Closing this list doesn’t delete them. Before you remove the computer, copy the text you need. Attachments can’t be copied here.'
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

/** The drafts of merged entries, until their person has dealt with them. */
export function MobileHomeLostDrafts(props: Props) {
  const { drafts, reload } = useLostDrafts(props)
  const [open, setOpen] = useState(false)
  const count = drafts.length
  const isShown = open && count > 0
  const show = () => {
    reload()
    setOpen(true)
  }
  return (
    <>
      {count > 0 ? <LostDraftsNotice count={count} onOpen={show} /> : null}
      <BottomDrawer visible={isShown} onClose={() => setOpen(false)}>
        <LostDraftsContent drafts={drafts} onChanged={reload} onClose={() => setOpen(false)} />
      </BottomDrawer>
    </>
  )
}
