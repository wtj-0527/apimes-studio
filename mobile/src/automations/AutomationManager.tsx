import { useLinkedAutomationRun } from './use-full-automation-run'
import { useAutomationSetupConsent } from './use-automation-setup-consent'
import { OrcaHookTrustDrawer } from '../components/hook-trust/OrcaHookTrustDrawer'
import { useAutomationRuns, type AutomationRunScope } from './use-automation-runs'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useAutomationCreateAttempt } from './use-automation-create-attempt'
import { ScrollView, View } from 'react-native'
import type { ExecutionHostId } from '../../../src/shared/execution-host/execution-host'
import { toAutomationOwnerPrecondition } from '../../../src/shared/automations/ownership/automation-owner-precondition'
import type { RpcClient } from '../transport/rpc/rpc-client-contract'
import { useAutomationPageStack } from './use-automation-page-stack'
import { AutomationPages, AutomationListPage } from './AutomationPages'
import {
  AutomationCatalogNotes,
  AutomationTabs,
  type AutomationHeaderBar
} from './AutomationControls'
import { useAutomationListSearch } from './AutomationList'
import { AutomationDetail, AutomationRunNowBar, automationDetailBar } from './AutomationDetail'
import type { AutomationEditorSection } from './AutomationEditor'
import { AutomationEditorSheet, type AutomationEditorRequest } from './AutomationEditorSheet'
import { leaveThrough, type AutomationLeaveSlot } from './AutomationEditorNavigation'
import { AutomationRecentRuns, useAutomationRunFilters } from './AutomationRunList'
import { useTransientToast } from '../components/feedback/TransientToast'
import { AutomationRunDetails, automationRunBar } from './AutomationRunDetails'
import type { MobileAutomationRow, MobileAutomationRun } from './automation-reply-schema'
import {
  automationDeleteWrite,
  automationRunWrite,
  automationShowRead,
  automationUpdateWrite
} from './automation-operations'
import { automationUpdateParams, type AutomationDraft } from './automation-draft'
import type { AutomationTargets } from './automation-target-inventory'
import { useAutomationCatalog, useStartOnAutomation } from './use-automation-catalog'
import { dropAutomationEditorDraft } from './automation-editor-draft-row'
import { automationStylesSheet as stylesSheet } from './automation-styles'
import { useAutomationProjectNames } from './use-automation-project-names'
import { intlLocaleFor } from '../i18n/ui-intl-locale'
import { useMobileTranslation, useMobileUiLocale } from '../i18n/use-mobile-translation'
import { useThemedStyles } from '../theme/themed-styles'

const ACTION_OPTIONS = { failWhenDisconnected: true }
const ownedBy = (row: MobileAutomationRow) => ({
  id: row.automation.id,
  expectedOwner: toAutomationOwnerPrecondition(row.item.selector)
})
const scopeOf = (row: MobileAutomationRow): AutomationRunScope => ({
  automationId: row.automation.id,
  expectedOwner: toAutomationOwnerPrecondition(row.item.selector)
})

export function AutomationManager(props: {
  client: RpcClient | null
  hostId: string
  executionHost?: ExecutionHostId
  startInEditor?: boolean
  startOnAutomation?: string
  startOnRun?: string
  startOnRuns?: boolean
  /** A targeted route owns its root. Back leaves the route instead of revealing the catalog. */
  onExit?: () => void
  renderHeader?: (tabs: ReactNode, bar: AutomationHeaderBar) => ReactNode
  leaveGuard?: AutomationLeaveSlot
}) {
  const styles = useThemedStyles(stylesSheet)
  const t = useMobileTranslation()
  const intlLocale = intlLocaleFor(useMobileUiLocale())
  const catalog = useAutomationCatalog(props.hostId, props.client, props.executionHost)
  const [tab, setTab] = useState<'automations' | 'runs'>('automations')
  const stack = useAutomationPageStack(() => setTab('automations'))
  const { opened, openedRun, detailVisit, openDetail, closeDetail } = stack
  const { openRun, openDetailRun, closeRun } = stack
  // Kept while the sheet slides away, so it leaves with what it showed.
  const [editor, setEditor] = useState<AutomationEditorRequest | null>(
    props.startInEditor ? { key: 0 } : null
  )
  const [editorOpen, setEditorOpen] = useState(props.startInEditor === true)
  function closeOn(saved: MobileAutomationRow) {
    setEditorOpen(false)
    openDetail(saved)
  }
  function openEditor(request: Omit<AutomationEditorRequest, 'key'>) {
    // The sheet shows the page's last failure, so an older one shouldn't greet it.
    catalog.setError(null)
    setEditor((current) => ({ ...request, key: (current?.key ?? 0) + 1 }))
    setEditorOpen(true)
  }
  const runFilters = useAutomationRunFilters(catalog.rows)
  const listSearch = useAutomationListSearch(catalog, tab)
  const toast = useTransientToast()
  const missingAutomation = useStartOnAutomation(
    catalog,
    props.startOnRun || opened ? undefined : props.startOnAutomation,
    (row) => openDetail(row, false)
  )
  const linked = useLinkedAutomationRun(
    props.client,
    catalog.connected,
    props.startOnAutomation,
    props.startOnRun,
    catalog.revision
  )
  const createAttempt = useAutomationCreateAttempt(
    catalog.rows,
    editorOpen && editor !== null && !editor.row,
    (saved, initialDraft) => {
      catalog.setError(null)
      openDetail(saved, !props.onExit)
      if (initialDraft) {
        openEditor({ row: saved, initialDraft })
      } else {
        setEditorOpen(false)
      }
    },
    catalog.isCurrentSnapshot,
    () => dropAutomationEditorDraft(props.executionHost)
  )
  const setupConsent = useAutomationSetupConsent(props.client, props.executionHost)
  const projectName = useAutomationProjectNames(
    props.hostId,
    props.client,
    props.executionHost === undefined
  )
  const currentRow =
    opened && catalog.rows.find((entry) => entry.automation.id === opened.automation.id)
  // One-time automations can disappear while their history is still open.
  const row = currentRow ?? opened
  const removed = !!opened && !currentRow
  const disabled = !catalog.connected || catalog.busy
  const rowScope = useMemo(() => (row ? scopeOf(row) : null), [row])
  const { scope } = runFilters
  const selectRun = useCallback((run: MobileAutomationRun) => openRun(run, scope), [openRun, scope])
  const selectRecentRun = useCallback(
    (run: MobileAutomationRun) => openDetailRun(detailVisit(), run, rowScope),
    [detailVisit, openDetailRun, rowScope]
  )
  const history = useAutomationRuns(
    props.client,
    openedRun ? openedRun.scope : row ? rowScope : scope,
    catalog.revision,
    catalog.connected,
    openedRun?.run,
    !removed && (row !== null || openedRun !== null || tab === 'runs')
  )
  function allRuns(automationId = '') {
    runFilters.selectAutomation(automationId)
    setTab('runs')
    closeDetail()
  }
  function toggle(selected: MobileAutomationRow, enabled: boolean) {
    void catalog.perform(
      async (client) =>
        automationUpdateWrite.interpret(
          await automationUpdateWrite.request(
            client,
            { ...ownedBy(selected), updates: { enabled } },
            ACTION_OPTIONS
          )
        ),
      ({ automation }) => {
        catalog.setRows((previous) =>
          previous.map((entry) =>
            entry.automation.id === automation.id ? { ...entry, automation } : entry
          )
        )
        stack.setOpened((current) =>
          current?.automation.id === automation.id ? { ...current, automation } : current
        )
      }
    )
  }
  function edit(selected: MobileAutomationRow, section?: AutomationEditorSection) {
    void catalog.perform(
      async (client) =>
        automationShowRead.interpret(
          await automationShowRead.request(client, ownedBy(selected), ACTION_OPTIONS)
        ),
      ({ automation }) =>
        openEditor({
          row: { ...selected, automation },
          ...(automation.bot ? {} : { section })
        })
    )
  }
  async function runNow(selected: MobileAutomationRow): Promise<boolean> {
    let accepted = false
    const visit = stack.detailVisit()
    await catalog.perform(
      async (client) =>
        automationRunWrite.interpret(
          await automationRunWrite.request(client, ownedBy(selected), ACTION_OPTIONS)
        ),
      ({ run }) => {
        accepted = true
        stack.openDetailRun(visit, run, scopeOf(selected))
      }
    )
    return accepted
  }
  function remove(selected: MobileAutomationRow) {
    void catalog.perform(
      async (client) =>
        automationDeleteWrite.interpret(
          await automationDeleteWrite.request(client, ownedBy(selected), ACTION_OPTIONS)
        ),
      () => {
        catalog.setRows((previous) =>
          previous.filter((entry) => entry.automation.id !== selected.automation.id)
        )
        if (props.onExit) {
          props.onExit()
        } else {
          closeDetail()
        }
      }
    )
  }
  function save(draft: AutomationDraft, original: AutomationDraft, targets: AutomationTargets) {
    const editing = editor?.row
    void catalog.perform(
      async (client, current) => {
        if (editing) {
          const prepared = await setupConsent.prepare(client, draft, targets, current, original)
          if (!prepared || !current()) {
            return null
          }
          const params = automationUpdateParams(editing.automation.id, prepared, original, targets)
          const result = automationUpdateWrite.interpret(
            await automationUpdateWrite.request(
              client,
              {
                ...params,
                expectedOwner: toAutomationOwnerPrecondition(editing.item.selector)
              },
              ACTION_OPTIONS
            )
          )
          return {
            automation: result.automation,
            item: params.destination
              ? { automationId: result.automation.id, selector: params.destination.selector }
              : editing.item
          }
        }
        await createAttempt.submit(client, draft, targets, catalog.capabilities, current, () =>
          setupConsent.prepare(client, draft, targets, current)
        )
        return null
      },
      (saved) => {
        if (!saved) {
          return
        }
        const id = saved.automation.id
        dropAutomationEditorDraft(props.executionHost, id)
        catalog.setRows((rows) => [...rows.filter((row) => row.automation.id !== id), saved])
        closeOn(saved)
      }
    )
  }
  const tabs = props.onExit ? null : (
    <AutomationTabs
      selected={tab}
      onSelect={(next) => leaveThrough(props.leaveGuard, () => setTab(next))}
      disabled={catalog.busy}
    />
  )
  const create = () => {
    createAttempt.reset()
    openEditor({})
  }
  const header = (bar: AutomationHeaderBar) =>
    props.renderHeader ? props.renderHeader(tabs, bar) : bar.page ? null : tabs
  const loadFailed = !catalog.loaded && catalog.error !== null
  const notes = (failedLoad: boolean) => (
    <AutomationCatalogNotes
      connected={catalog.connected}
      error={catalog.error}
      hostOutdated={catalog.hostOutdated}
      failedLoad={failedLoad}
      onRetry={disabled ? null : () => void catalog.refresh(true)}
    />
  )
  const listPage = (
    <View style={styles.screen}>
      {header({
        trailing: <AutomationNewButton disabled={disabled || !catalog.loaded} onPress={create} />
      })}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.grouped,
          // The bar's height counts the bottom inset the screen already pads.
          barHeight !== null && { paddingBottom: Math.max(barHeight - insets.bottom, 0) }
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {notes(loadFailed)}
        {loadFailed ? null : runsTab ? (
          <AutomationRunsView
            query={runFilters.query}
            outcome={runFilters.outcome}
            history={history}
            connected={catalog.connected}
            live={!stack.listCovered}
            onSelect={selectRun}
          />
        ) : (
          <AutomationList
            rows={catalog.rows}
            loaded={catalog.loaded}
            search={listSearch}
            disabled={disabled}
            projectName={projectName}
            onCreate={create}
            onOpen={(selected) => openDetail(selected)}
            onToggle={toggle}
          />
        )}
      </ScrollView>
      {runsTab && !loadFailed ? (
        <AutomationRunsBar filters={runFilters} rows={catalog.rows} />
      ) : null}
      <AutomationListBar search={listSearch} covered={stack.listCovered} />
    </View>
  )
  const run = openedRun?.run ?? linked?.run
  const runPage = run ? (
    <View style={styles.screen}>
      {header(
        automationRunBar(
          history.selected ?? run,
          linked?.run && props.onExit ? props.onExit : stack.closeRun,
          toast.showToast,
          t
        )
      )}
      <AutomationRunDetails
        run={run}
        client={props.client}
        hostId={props.hostId}
        executionHost={props.executionHost}
        connected={catalog.connected}
        history={history}
        notes={notes(false)}
        toast={toast.message}
      />
    </View>
  ) : null
  const detailPage = row ? (
    <View style={styles.screen}>
      {header(
        automationDetailBar(
          row,
          props.onExit ?? closeDetail,
          {
            disabled: disabled || removed,
            onEdit: () => edit(row),
            onRuns: () => allRuns(row.automation.id),
            onDelete: () => remove(row)
          },
          t,
          intlLocale
        )
      )}
      <ScrollView
        style={styles.screen}
        contentContainerStyle={styles.grouped}
        keyboardShouldPersistTaps="handled"
      >
        {notes(false)}
        <AutomationDetail
          row={row}
          client={props.client}
          disabled={disabled || removed}
          projectName={projectName(row.automation)}
          onToggle={(enabled) => toggle(row, enabled)}
          onEdit={(section) => edit(row, section)}
        />
        <AutomationRecentRuns
          history={history}
          connected={catalog.connected}
          live={!stack.detailCovered}
          onSelect={selectRecentRun}
        />
      </ScrollView>
      <AutomationRunNowBar
        disabled={disabled || removed || row.item.selector.kind === 'orphan'}
        onRun={() => runNow(row)}
      />
    </View>
  ) : null
  return (
    <>
      {linked?.run ? (
        runPage
      ) : (
        <AutomationPages stack={stack} list={listPage} detail={detailPage} run={runPage} />
      )}
      <AutomationEditorSheet
        request={editor}
        open={editorOpen}
        client={props.client}
        hostId={props.hostId}
        executionHost={props.executionHost}
        catalog={catalog}
        leaveGuard={props.leaveGuard}
        onDraftChange={createAttempt.observeDraft}
        onClose={() => {
          setEditorOpen(false)
          if (props.startInEditor && !opened) {
            props.onExit?.()
          }
        }}
        onAfterClose={(key) => setEditor((current) => (current?.key === key ? null : current))}
        onSave={save}
        onBotSaved={(saved) => {
          catalog.setRows((rows) =>
            rows.map((entry) => (entry.automation.id === saved.automation.id ? saved : entry))
          )
          void catalog.refresh()
          closeOn(saved)
        }}
      >
        <OrcaHookTrustDrawer {...setupConsent.drawer} />
      </AutomationEditorSheet>
    </>
  )
}
