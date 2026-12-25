import momoUrl from '../../../../../resources/apimes-pets/apimes-momo.webp?url'
import { defineFixture } from '@/component-fixtures/component-fixture'
import { getDefaultSettings } from '../../../../shared/orca-profiles/constants'
import {
  CHAT_WIDTH,
  type ChatMemory,
  type ChatRow,
  type PetChatBridge
} from '../../../../shared/pets/pet-chat'
import { useTranslate } from '@/i18n/use-translate'
import { PetChat } from './PetChat'
import { chatLabels } from './pet-chat-labels'
import '../native-chat/appearance/native-chat-appearance.css'
import '../native-chat/markdown/native-chat-markdown.css'

const bridge: PetChatBridge = { action() {}, remember() {}, listen() {}, send: async () => 'sent' }
const answer =
  '**搜索结果已更新**\n\n已修复重复索引的问题，保留了 **最近访问** 的排序。\n\n- 首次搜索耗时降低了 32%\n- 已通过 `search-cache` 的回归检查\n\n可以在 [项目文档](https://example.org) 中查看详细说明。'
function Example({ mode }: { mode: string }) {
  const labels = chatLabels(useTranslate())
  const row: ChatRow = {
    paneKey: 'a',
    worktreeId: 'home',
    updated: 20,
    title: '开发',
    avatar: '开',
    mascot: { id: 'A1', outfit: null },
    waiting: false,
    working: false,
    writable: true,
    text: answer,
    preview: ''
  }
  const rows = [row]
  if (mode === 'sessions' || mode === 'waitingDot') {
    row.title = '开发 · 工作区搜索优化'
    rows.push(
      { ...row, paneKey: 'b', title: '开发 · 修复登录页面的加载状态和网络异常提示' },
      { ...row, paneKey: 'c', title: '设计', avatar: '设', mascot: undefined, waiting: true }
    )
  }
  if (mode === 'permission') {
    row.waiting = true
    row.writable = false
  }
  if (mode === 'attachments') {
    row.text =
      '![a](a) ![b](b)\n\n[file](local)\n\n源文件也已整理好。\n\n<attachment>file</attachment><file>next</file>'
  }
  if (mode === 'empty' || mode === 'busy') {
    row.text = ''
  }
  if (mode === 'streaming' || mode === 'busy') {
    row.working = true
  }
  if (mode === 'streaming') {
    row.text = '已找到重复索引的原因，正在检查其他工作区。'
  }
  if (mode === 'english') {
    row.title = 'Engineering'
    row.avatar = 'E'
    row.text = 'Search results are up to date. The regression checks passed.'
  }
  if (mode === 'long') {
    row.title = '开发 · 工作区搜索优化与跨设备同步的回归检查和后续改进'
    row.text = Array(4).fill(answer).join('\n\n')
  }
  const drafts: ChatMemory['drafts'] =
    mode === 'failed' || mode === 'multiline'
      ? {
          a: {
            text: '请继续检查其他工作区。\n完成后告诉我结果。',
            errorKey: mode === 'failed' ? 'failed' : undefined
          }
        }
      : {}
  return (
    <PetChat
      data={{
        rows,
        labels,
        dark: document.documentElement.classList.contains('dark'),
        memory: { drafts }
      }}
      row={row}
      bridge={bridge}
      openingId={1}
      choose={() => {}}
      otherWaiting={rows.some((item) => item !== row && item.waiting)}
    />
  )
}
function example(mode: string) {
  return defineFixture({
    width: CHAT_WIDTH + 32,
    store: {
      settings: { ...getDefaultSettings('/tmp'), uiLanguage: mode === 'english' ? 'en' : 'zh' }
    },
    render: () => <Example mode={mode} />,
    interact(frame) {
      if (mode === 'sessions') {
        frame.querySelector<HTMLButtonElement>('button[aria-expanded]')?.click()
      }
    }
  })
}
export const reply = example('reply')
export const sessions = example('sessions')
export const waitingDot = example('waitingDot')
export const permission = example('permission')
export const attachments = example('attachments')
export const busy = example('busy')
export const empty = example('empty')
export const streaming = example('streaming')
export const english = example('english')
export const long = example('long')
export const failed = example('failed')
export const multiline = example('multiline')

export const rightSide = defineFixture({
  width: 560,
  store: { settings: { ...getDefaultSettings('/tmp'), uiLanguage: 'zh' } },
  render: () => (
    <div className="flex items-center justify-center bg-muted py-6">
      <div style={{ width: CHAT_WIDTH }}>
        <Example mode="reply" />
      </div>
      <div
        className="size-32"
        style={{ backgroundImage: `url(${momoUrl})`, backgroundSize: '800% 900%' }}
      />
    </div>
  )
})
