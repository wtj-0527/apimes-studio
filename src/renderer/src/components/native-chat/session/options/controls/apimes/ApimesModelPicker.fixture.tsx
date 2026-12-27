import { useEffect, useState } from 'react'
import { useAppStore } from '@/store'
import { i18n, loadRendererUiLanguage } from '@/i18n/i18n'
import { createCompatibleRuntimeStatusResponse } from '@/runtime/rpc/testing/runtime-compatibility-test-fixture'
import { defineFixture } from '../../../../../../component-fixtures/component-fixture'
import type { AgentSessionModelCatalogResult } from '../../../../../../../../shared/agent-session/agent-session-wire'
import { getAgentSessionOptionCatalog } from '../../../../../../../../shared/agent-session/options/agent-session-option-catalog'
import {
  applyStructuredAgentSessionModelCatalog,
  commitStructuredAgentSessionOption,
  createStructuredAgentSessionOptionState
} from '../../../../../../../../shared/agent-session/options/structured-agent-session-options'
import { structuredAgentSessionOptionSnapshot } from '../../../../../../../../shared/agent-session/options/view/structured-agent-session-option-snapshot'
import type { SessionOptionsSurface } from '../../../../../../../../shared/native-chat/input/native-chat-session-options'
import { ApimesModelPickerSetupContext } from '../../../../host-access/apimes-model-picker-setup'
import { NativeChatSessionOptionPickers } from '../NativeChatSessionOptionPickers'

const REMOTE = 'remote-mac'
const PLAN: readonly (string | [id: string, label: string])[] = [
  ['gpt-5.6-luna', 'GPT-5.6 Luna'],
  ['gpt-5.6-sol', 'GPT-5.6 Sol'],
  ['gpt-6-astra', 'GPT-6 Astra'],
  ['gpt-6-sol', 'GPT-6 Sol'],
  ['gpt-6.1-sol', 'GPT-6.1 Sol'],
  ['gpt-6.2-sol', 'GPT-6.2 Sol'],
  ['gpt-6.2-astra', 'GPT-6.2 Astra'],
  ['gpt-6.3-astra', 'GPT-6.3 Astra'],
  'claude-fable-5',
  'claude-fable-5-1',
  'claude-fable-5-2',
  'claude-haiku-4-5-20251001',
  'claude-haiku-5-5',
  'claude-opus-4-5-20251101',
  'claude-opus-4-6',
  'claude-opus-5-5',
  'claude-opus-5-6',
  'claude-sonnet-4-6',
  'claude-sonnet-5-5',
  'claude-sonnet-5-6'
]
const OWN: readonly [id: string, label: string, resolved: string][] = [
  ['own/opus', 'Opus', 'claude-opus-5-5'],
  ['own/fable', 'Fable', 'claude-fable-5-1'],
  ['own/sonnet', 'Sonnet', 'claude-sonnet-5-5'],
  ['own/haiku', 'Haiku', 'claude-haiku-5-5']
]
const efforts = ['Low', 'Medium', 'High', 'Extra high', 'Max'].map((label) => ({
  value: label === 'Extra high' ? 'xhigh' : label.toLowerCase(),
  label
}))

/** What the paired computer answers for its chat (apimes-model-catalog.ts). */
const remoteCatalog: AgentSessionModelCatalogResult = {
  origin: 'probe',
  fetchedAt: 1,
  models: [
    ...PLAN.map((entry) => {
      const [id, label] = typeof entry === 'string' ? [entry, entry] : entry
      return { id, label, description: 'APIMes', isDefault: false, efforts }
    }),
    ...OWN.map(([id, label, resolvedModel]) => ({
      id,
      label,
      resolvedModel,
      isDefault: false,
      efforts
    }))
  ]
}

function chatOptions() {
  const seed = getAgentSessionOptionCatalog('claude')
  if (!seed) {
    throw new Error('Claude has no option catalog')
  }
  const listed = applyStructuredAgentSessionModelCatalog(
    createStructuredAgentSessionOptionState('claude', seed),
    seed,
    remoteCatalog,
    { newLaunch: false, coherentCatalog: true }
  )
  return structuredAgentSessionOptionSnapshot(
    commitStructuredAgentSessionOption(
      commitStructuredAgentSessionOption(listed, 'model', 'claude-opus-5-6'),
      'effort',
      'medium'
    )
  )
}

function stubPairedComputer(): void {
  const environments: unknown = window.api.runtimeEnvironments
  Reflect.set(window.api, 'runtimeEnvironments', {
    ...(typeof environments === 'object' ? environments : {}),
    call: async ({ method }: { method: string }) =>
      method === 'status.get'
        ? createCompatibleRuntimeStatusResponse(REMOTE)
        : method === 'ui.getModelFavorites'
          ? { ok: true, result: { revision: 1, pins: ['apimes:claude-opus-5-6'], recent: [] } }
          : { ok: false, error: { code: 'runtime_error', message: method } }
  })
}

const setup = {
  signIn: null,
  install: null,
  host: { kind: 'environment' as const, environmentId: REMOTE }
}

function RemoteChatPicker({ language }: { language: 'en' | 'zh' }): React.JSX.Element | null {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    useAppStore.setState((state) => ({
      settings: state.settings && { ...state.settings, uiLanguage: language }
    }))
    void loadRendererUiLanguage(language)
      .then((loaded) => i18n.changeLanguage(loaded))
      .then(() => setReady(true))
    return () => void i18n.changeLanguage('en')
  }, [language])
  if (!ready) {
    return null
  }
  const snapshot = chatOptions()
  const settled = async () => ({ ok: true as const, snapshot })
  const surface: SessionOptionsSurface = {
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    setOption: settled,
    invokeAction: settled
  }
  return (
    <div className="native-chat-appearance flex min-h-[440px] flex-col justify-end bg-chat-pane p-4">
      <div className="flex justify-end rounded-xl border border-chat-composer-border bg-chat-composer-surface px-2.5 py-2">
        <ApimesModelPickerSetupContext value={setup}>
          <NativeChatSessionOptionPickers
            surface={surface}
            snapshot={snapshot}
            isWorking={false}
            agent="claude"
            defaultOpen
          />
        </ApimesModelPickerSetupContext>
      </div>
    </div>
  )
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

async function appear(selector: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 80; tries++) {
    const found = document.querySelector<HTMLElement>(selector)
    if (found) {
      return found
    }
    await pause(25)
  }
  throw new Error(`${selector} never appeared`)
}

function type(input: HTMLElement, query: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, query)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

/** Browses the APIMes tab with its older models open, as a person does before searching. */
function remoteChat(
  language: 'en' | 'zh',
  query: string,
  { tab = 'apimes', scrollTo }: { tab?: string; scrollTo?: 'top' | 'end' } = {}
) {
  return defineFixture({
    width: 460,
    setup: stubPairedComputer,
    render: () => <RemoteChatPicker language={language} />,
    interact: async () => {
      // The Frequent tab shows once the paired computer answers for its pins.
      await appear('[data-apimes-model-section="frequent"]')
      ;(await appear(`[data-apimes-model-section="${tab}"]`)).click()
      await pause(50)
      if (tab === 'apimes') {
        ;(await appear('[cmdk-item][data-value="__legacy__"]')).click()
        await pause(50)
      }
      const input = await appear('[cmdk-input]')
      for (let end = 1; end <= query.length; end++) {
        type(input, query.slice(0, end))
        await pause(20)
      }
      await pause(250)
      if (scrollTo) {
        const list = await appear('[cmdk-list]')
        list.scrollTop = scrollTo === 'top' ? 0 : list.scrollHeight
      }
    }
  })
}

export const allZh = remoteChat('zh', '')
export const allEn = remoteChat('en', '')
export const allTopZh = remoteChat('zh', '', { scrollTo: 'top' })
export const allTopEn = remoteChat('en', '', { scrollTo: 'top' })
export const allEndZh = remoteChat('zh', '', { scrollTo: 'end' })
export const allEndEn = remoteChat('en', '', { scrollTo: 'end' })
export const longSearchZh = remoteChat('zh', 'claude')
export const fableZh = remoteChat('zh', 'fable')
export const fableEn = remoteChat('en', 'fable')
export const gptZh = remoteChat('zh', 'gpt-6.2')
export const gptEn = remoteChat('en', 'gpt-6.2')
export const noMatchZh = remoteChat('zh', 'no-such-model')
export const noMatchEn = remoteChat('en', 'no-such-model')
export const frequentZh = remoteChat('zh', '', { tab: 'frequent' })
export const frequentSearchZh = remoteChat('zh', 'fable', { tab: 'frequent' })
export const ownZh = remoteChat('zh', 'fable', { tab: 'own' })
