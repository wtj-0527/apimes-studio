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
import type { HostWorktreeInfo } from '../worktree/catalog/home-worktree-info'

type Props = {
  hosts: readonly HostCatalogEntry[]
  states: Readonly<Record<string, ConnectionState>>
  worktreeInfo: Readonly<Record<string, HostWorktreeInfo>>
}

/** Every workspace a connected host lists now; null until it has. */
function listedWorkspaces(info: HostWorktreeInfo | undefined): Set<string> | null {
  if (!info?.rows || info.catalogUnavailable || info.staleCounts) {
    return null
  }
  const rows = [...info.rows, ...(info.wslWorkspaces ?? []).flatMap((server) => server.rows)]
  return new Set([...rows.map((row) => row.worktreeId), ...(info.botHomeWorktreeIds ?? [])])
}

function useLostDrafts({ hosts, states, worktreeInfo }: Props) {
  const [found, setFound] = useState<Readonly<Record<string, readonly LostDraft[]>>>({})
  const [round, setRound] = useState(0)
  // By value: the catalog changes far more often than what is missing from it.
  const wanted = JSON.stringify(
    hosts.flatMap(({ id, formerWorkspaces = [] }) => {
      const listed =
        formerWorkspaces.length > 0 && states[id] === 'connected'
          ? listedWorkspaces(worktreeInfo[id])
          : null
      return listed
        ? [
            {
              id,
              formerWorkspaces,
              known: formerWorkspaces.flatMap((one) => (listed.has(one.id) ? [one.id] : []))
            }
          ]
        : []
    })
  )
  useEffect(() => {
    let isStale = false
    const asked: { id: string; formerWorkspaces: { id: string }[]; known: string[] }[] =
      JSON.parse(wanted)
    for (const { known, ...host } of asked) {
      findLostDrafts(processDeviceStore(), host, new Set(known))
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
  const text = [
    draft.text,
    attachments === 0
      ? ''
      : attachments === 1
        ? t('home.lostDrafts.attachments_one', '{{count}} attachment', { count: attachments })
        : t('home.lostDrafts.attachments_other', '{{count}} attachments', { count: attachments })
  ]
    .filter(Boolean)
    .join('\n')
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
        message={t('home.lostDrafts.deleteMessage', 'It can’t be brought back.')}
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
            'Their workspaces are no longer on this computer. Closing this list doesn’t delete drafts. Before you remove the computer, copy the text you need. Attachments can’t be copied here.'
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
              ? t('home.lostDrafts.notice_one', '{{count}} draft has no matching workspace', {
                  count
                })
              : t('home.lostDrafts.notice_other', '{{count}} drafts have no matching workspace', {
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

/** Drafts a merged computer has no workspace for, until their person has dealt with them. */
export function MobileHomeLostDrafts(props: Props) {
  const { drafts, reload } = useLostDrafts(props)
  const [open, setOpen] = useState(false)
  const count = drafts.length
  const isShown = open && count > 0
  return (
    <>
      {count > 0 ? <LostDraftsNotice count={count} onOpen={() => setOpen(true)} /> : null}
      <BottomDrawer visible={isShown} onClose={() => setOpen(false)}>
        <LostDraftsContent drafts={drafts} onChanged={reload} onClose={() => setOpen(false)} />
      </BottomDrawer>
    </>
  )
}
