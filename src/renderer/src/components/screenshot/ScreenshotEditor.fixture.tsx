import { useState } from 'react'
import { defineFixture } from '../../component-fixtures/component-fixture'
import { setRendererUiLanguage } from '@/i18n/i18n'
import type { UiLanguage } from '#shared/i18n/ui-language'
import type { ScreenshotOverlayFrame } from '#shared/screenshot/screenshot-contract'
import { ScreenshotEditor } from './ScreenshotEditor'
import type { ScreenshotShape } from './screenshot-paint'
import type { ScreenshotEditorSeed, ScreenshotTool } from './use-screenshot-editor'

const SCREEN = { width: 960, height: 600 }
const SCALE = 2
const RED = '#ef4444'

/** An invented desktop: never a real screen. */
function sampleFrame(dark: boolean): ScreenshotOverlayFrame {
  const canvas = document.createElement('canvas')
  canvas.width = SCREEN.width * SCALE
  canvas.height = SCREEN.height * SCALE
  const ctx = canvas.getContext('2d')!
  ctx.scale(SCALE, SCALE)
  const sky = ctx.createLinearGradient(0, 0, SCREEN.width, SCREEN.height)
  sky.addColorStop(0, '#0f766e')
  sky.addColorStop(1, '#1e3a8a')
  ctx.fillStyle = sky
  ctx.fillRect(0, 0, SCREEN.width, SCREEN.height)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(180, 90, 600, 420)
  ctx.fillStyle = '#e5e7eb'
  ctx.fillRect(180, 90, 600, 36)
  ctx.fillStyle = '#111827'
  ctx.font = '600 15px system-ui'
  ctx.fillText('示例窗口 Sample window', 200, 114)
  ctx.font = '16px system-ui'
  const rows = [
    '订单编号 DEMO-0001　状态：已发货',
    '测试账号 test@example.com',
    '测试密钥 demo-key-000-111-222',
    'The quick brown fox jumps over the lazy dog.',
    '这里是测试数据，不是真实屏幕。'
  ]
  rows.forEach((row, index) => ctx.fillText(row, 210, 180 + index * 54))
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height)
  const bgra = new Uint8Array(data.length)
  for (let i = 0; i < data.length; i += 4) {
    bgra[i] = data[i + 2]
    bgra[i + 1] = data[i + 1]
    bgra[i + 2] = data[i]
    bgra[i + 3] = 255
  }
  return {
    width: canvas.width,
    height: canvas.height,
    bgra,
    topInset: 0,
    dark,
    language: 'zh',
    mac: true
  }
}

let doneExport: (() => void) | null = null

function EditorFixture({ seed }: { seed: ScreenshotEditorSeed }): React.JSX.Element {
  const [frame] = useState(() => sampleFrame(document.documentElement.classList.contains('dark')))
  const [picture, setPicture] = useState<string | null>(null)
  if (picture) {
    return <img alt="" src={picture} style={{ width: seed.selection?.width ?? 0 }} />
  }
  return (
    <ScreenshotEditor
      frame={frame}
      screen={SCREEN}
      seed={seed}
      onClaim={() => {}}
      onCancel={() => {}}
      onFinish={(png) => {
        if (png) {
          setPicture(URL.createObjectURL(new Blob([new Uint8Array(png)], { type: 'image/png' })))
          doneExport?.()
        }
      }}
    />
  )
}

const paint = (): Promise<void> =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))

function editorFixture(
  seed: ScreenshotEditorSeed,
  {
    language = 'zh',
    exported = false,
    hover
  }: { language?: UiLanguage; exported?: boolean; hover?: number } = {}
) {
  return defineFixture({
    width: SCREEN.width + 32,
    render: () => <EditorFixture seed={seed} />,
    interact: async (frame) => {
      await setRendererUiLanguage(language)
      await paint()
      if (exported) {
        const done = new Promise<void>((resolve) => {
          doneExport = resolve
        })
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
        await done
        await frame.querySelector('img')?.decode()
      }
      if (hover !== undefined) {
        frame
          .querySelectorAll('[role="toolbar"] button')
          [hover].dispatchEvent(
            new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse' })
          )
        await new Promise((resolve) => setTimeout(resolve, 900))
      }
      await paint()
    }
  })
}

const at = (x: number, y: number, width = 260, height = 160) => ({ x, y, width, height })
const window_ = at(180, 90, 600, 420)
const rect: ScreenshotShape = {
  id: 'rect',
  kind: 'rect',
  color: RED,
  width: 4,
  from: { x: 200, y: 160 },
  to: { x: 500, y: 194 }
}
const arrow: ScreenshotShape = {
  id: 'arrow',
  kind: 'arrow',
  color: '#3b82f6',
  width: 4,
  from: { x: 700, y: 250 },
  to: { x: 510, y: 182 }
}
const pen: ScreenshotShape = {
  id: 'pen',
  kind: 'pen',
  color: '#22c55e',
  width: 4,
  points: Array.from({ length: 60 }, (_, i) => ({ x: 210 + i * 5.6, y: 350 + Math.sin(i / 3) * 5 }))
}
const text: ScreenshotShape = {
  id: 'text',
  kind: 'text',
  color: RED,
  fontSize: 24,
  at: { x: 520, y: 380 },
  text: '这里要改\nPlease fix'
}
const mosaic: ScreenshotShape = {
  id: 'mosaic',
  kind: 'mosaic',
  from: { x: 270, y: 216 },
  to: { x: 470, y: 302 }
}
const marked = (shapes: ScreenshotShape[], tool: ScreenshotTool) =>
  editorFixture({ selection: window_, shapes, tool })

export const beforeSelecting = editorFixture({})
export const selection = editorFixture({ selection: at(300, 160, 360, 200) })
export const selectionEnglish = editorFixture(
  { selection: at(300, 160, 360, 200), tool: 'arrow' },
  { language: 'en' }
)
export const cornerTopLeft = editorFixture({ selection: at(0, 0), tool: 'rect' })
export const cornerTopRight = editorFixture({ selection: at(700, 0), tool: 'rect' })
export const cornerBottomLeft = editorFixture({ selection: at(0, 440), tool: 'rect' })
export const cornerBottomRight = editorFixture({ selection: at(700, 440), tool: 'rect' })
export const wholeScreen = editorFixture({ selection: at(0, 0, 960, 600), tool: 'pen' })
export const markRect = marked([rect], 'rect')
export const markArrow = marked([arrow], 'arrow')
export const markPen = marked([pen], 'pen')
export const markText = marked([text], 'text')
export const markMosaic = marked([mosaic], 'mosaic')
export const everyMark = editorFixture(
  { selection: window_, shapes: [rect, arrow, pen, text, mosaic] },
  { hover: 4 }
)
export const editingText = editorFixture({
  selection: window_,
  tool: 'text',
  editing: { id: 'draft', at: { x: 520, y: 380 }, text: '正在输入的\n第二行 text' }
})
/** Same words as `editingText`, painted: the two must line up. */
export const editedText = editorFixture({
  selection: window_,
  tool: 'text',
  shapes: [
    {
      id: 'draft',
      kind: 'text',
      color: RED,
      fontSize: 24,
      at: { x: 520, y: 380 },
      text: '正在输入的\n第二行 text'
    }
  ]
})
export const exported = editorFixture(
  { selection: window_, shapes: [rect, arrow, pen, text, mosaic] },
  { exported: true }
)
