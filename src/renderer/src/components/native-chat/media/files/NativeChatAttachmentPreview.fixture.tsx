import { defineFixture } from '../../../../component-fixtures/component-fixture'
import { holdBrowserAttachmentFiles } from '@/lib/files/drop/browser-attachment-files'
import { setRendererUiLanguage } from '@/i18n/i18n'
import {
  MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
  RUNTIME_PROTOCOL_VERSION
} from '#shared/remote-runtime/protocol/protocol-version'
import { AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY } from '#shared/agent-session/capabilities/agent-session-runtime-capabilities'
import { AGENT_SESSION_ATTACHMENT_MAX_BYTES } from '../../../../../../shared/agent-session/agent-session-attachments'
import { stageNativeChatDraftFile } from '@/store/native-chat/drafts/native-chat-draft-attachment-staging'
import { NativeChatImageViewer } from '../images/NativeChatImageAttachments'
import { NativeChatAttachmentPreview } from './NativeChatAttachmentPreview'

const SCOPE = 'agent-session:fixture-client-preview'
const REMOTE_TARGET = { kind: 'environment' as const, environmentId: 'env-demo-server' }
const REMOTE_CONTEXT = {
  target: REMOTE_TARGET,
  worktreeId: 'wt-demo',
  worktreePath: '/srv/demo-repo'
}

const SAMPLE_TEXT = [
  '# Pending client-local file preview',
  '',
  'Attached from this computer while paired to demo-server.',
  'Header actions: Copy, Save, Close (no remote workspace menu).'
].join('\n')

function setupClientFile(path: string, size: number, content = SAMPLE_TEXT): void {
  stageNativeChatDraftFile(SCOPE, path)
  Reflect.set(window.api.fs, 'stat', async () => ({
    isDirectory: false,
    size,
    mtime: 1_700_000_000_000
  }))
  Reflect.set(
    window.api.fs,
    'readFileChunk',
    async ({ offset, length }: { offset: number; length: number }) => {
      const slice = content.slice(offset, offset + length)
      return {
        contentBase64: btoa(slice),
        bytesRead: slice.length,
        eof: offset + slice.length >= size
      }
    }
  )
}

export const clientTextPreview = defineFixture({
  width: 960,
  setup: () => setupClientFile('/Users/demo/notes.md', SAMPLE_TEXT.length),
  render: () => (
    <div className="h-[540px] w-full bg-chat-canvas">
      <NativeChatAttachmentPreview
        path="/Users/demo/notes.md"
        stagedScope={SCOPE}
        target={REMOTE_TARGET}
        runtimeContext={REMOTE_CONTEXT}
        onClose={() => {}}
      />
    </div>
  )
})

export const clientOverBudgetPreview = defineFixture({
  width: 960,
  setup: () =>
    setupClientFile('/Users/demo/demo-recording.mov', AGENT_SESSION_ATTACHMENT_MAX_BYTES + 1, ''),
  render: () => (
    <div className="h-[540px] w-full bg-chat-canvas">
      <NativeChatAttachmentPreview
        path="/Users/demo/demo-recording.mov"
        stagedScope={SCOPE}
        target={REMOTE_TARGET}
        runtimeContext={REMOTE_CONTEXT}
        onClose={() => {}}
      />
    </div>
  )
})

export const clientReadFailedPreview = defineFixture({
  width: 960,
  setup: () => {
    stageNativeChatDraftFile(SCOPE, '/Users/demo/missing-notes.txt')
    Reflect.set(window.api.fs, 'stat', async () => {
      throw new Error('ENOENT')
    })
    Reflect.set(window.api.fs, 'readFileChunk', async () => {
      throw new Error('ENOENT')
    })
  },
  render: () => (
    <div className="h-[540px] w-full bg-chat-canvas">
      <NativeChatAttachmentPreview
        path="/Users/demo/missing-notes.txt"
        stagedScope={SCOPE}
        target={REMOTE_TARGET}
        runtimeContext={REMOTE_CONTEXT}
        onClose={() => {}}
      />
    </div>
  )
})

const PAGE_PATH =
  '/srv/agent-session-attachments/0b6f2c1e-1a2b-4c3d-8e9f-0a1b2c3d4e5f/活动页 mobile.html'
const PAGE = [
  '<!doctype html><html><head><style>',
  'body{margin:0;font-family:system-ui;background:#fbf6ee;color:#2b2118}',
  'header{padding:48px 32px;background:#f4c98b}section{padding:32px}',
  '</style></head><body><header><h1>山雀咖啡 Titmouse Coffee</h1><p>桂花拿铁 Osmanthus latte</p></header>',
  '<section><h2>价格 Prices</h2><p>¥28 / ¥32</p></section></body></html>'
].join('\n')

type PageRequest = { method: string; params?: { offset: number; length: number } }

/** A page kept on another computer whose app is too old to take edits. */
function setupPageElsewhere(): void {
  const bytes = new TextEncoder().encode(PAGE)
  const answer = ({ method, params }: PageRequest) => {
    const offset = params?.offset ?? 0
    const part = bytes.slice(offset, offset + (params?.length ?? 0))
    const result =
      method === 'status.get'
        ? {
            runtimeId: 'demo',
            graphStatus: 'ready',
            runtimeProtocolVersion: RUNTIME_PROTOCOL_VERSION,
            minCompatibleRuntimeClientVersion: MIN_COMPATIBLE_RUNTIME_CLIENT_VERSION,
            capabilities: [AGENT_SESSION_TEXT_ATTACHMENT_READ_CAPABILITY]
          }
        : {
            snapshot: '0'.repeat(64),
            size: bytes.length,
            bytesRead: part.length,
            contentBase64: btoa(String.fromCharCode(...part)),
            eof: offset + part.length >= bytes.length
          }
    return { id: 'fixture', ok: true, result, _meta: { runtimeId: 'demo' } }
  }
  const environments: unknown = window.api.runtimeEnvironments
  Reflect.set(window.api, 'runtimeEnvironments', {
    ...Object(environments),
    call: async (request: PageRequest) => answer(request),
    subscribe: async (
      request: PageRequest,
      handlers: { onResponse: (response: unknown) => void }
    ) => {
      handlers.onResponse(answer(request))
      return { unsubscribe: () => {} }
    }
  })
}

const pageElsewhere = (): React.JSX.Element => (
  <div className="h-[540px] w-full bg-chat-canvas">
    <NativeChatAttachmentPreview
      path={PAGE_PATH}
      target={REMOTE_TARGET}
      runtimeContext={REMOTE_CONTEXT}
      onClose={() => {}}
    />
  </div>
)

export const pagePreview = defineFixture({
  width: 960,
  setup: setupPageElsewhere,
  interact: () => setRendererUiLanguage('zh'),
  render: pageElsewhere
})

export const pageCodeReadOnly = defineFixture({
  width: 420,
  setup: setupPageElsewhere,
  interact: async () => {
    await setRendererUiLanguage('en')
    await new Promise((resolve) => setTimeout(resolve, 300))
    Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'))
      .find((item) => item.textContent === 'Code')
      ?.click()
  },
  render: pageElsewhere
})

const PENDING_IMAGE_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400">',
  '<rect width="640" height="400" rx="12" fill="#0f172a"/>',
  '<rect x="36" y="36" width="568" height="48" rx="8" fill="#1e293b"/>',
  '<rect x="56" y="54" width="180" height="12" rx="6" fill="#38bdf8"/>',
  '<rect x="36" y="108" width="272" height="256" rx="8" fill="#1e293b"/>',
  '<rect x="332" y="108" width="272" height="256" rx="8" fill="#1e293b"/>',
  '<rect x="56" y="132" width="200" height="14" rx="4" fill="#94a3b8"/>',
  '<rect x="56" y="160" width="160" height="10" rx="4" fill="#475569"/>',
  '<rect x="352" y="132" width="220" height="14" rx="4" fill="#94a3b8"/>',
  '<rect x="352" y="160" width="180" height="10" rx="4" fill="#475569"/>',
  '</svg>'
].join('')

let pendingImageToken = ''

export const pendingImagePreview = defineFixture({
  width: 960,
  setup: () => {
    const [token] = holdBrowserAttachmentFiles([
      new File([PENDING_IMAGE_SVG], 'screenshot.svg', { type: 'image/svg+xml' })
    ])
    pendingImageToken = token
    stageNativeChatDraftFile(SCOPE, token)
  },
  render: () => (
    <div className="h-[540px] w-full bg-chat-canvas">
      <NativeChatImageViewer
        blocks={[{ type: 'image-ref', path: pendingImageToken, alt: 'screenshot.png' }]}
        index={0}
        onIndexChange={() => {}}
        runtimeContext={REMOTE_CONTEXT}
        stagedScope={SCOPE}
      />
    </div>
  )
})
