import { createElement } from 'react'
import { act, create, type ReactTestRenderer } from 'react-test-renderer'
import { expect, it, vi } from 'vitest'
import { savedMediaReader } from '../../files/attachments/saved-media-reader'
import { useFileSharer } from './file-sharer.web'
import type { FileSharer } from './file-sharer-contract'

vi.mock('../host-os', () => ({ hostOs: () => 'android' }))
vi.mock('../../navigation/workspace-execution-host', () => ({
  useWorkspaceExecutionHost: () => undefined
}))
vi.mock('../../transport/connection/client-context.web', () => ({
  usePageBridgeClient: () => ({})
}))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }))
vi.mock('../../mobile-web-shell/bridge/native-capabilities/use-native-verbs', () => ({
  useNativeVerbs: () => ({
    canShareFiles: true,
    readSavedMedia: async () => undefined,
    fileShareProgress: async () => ({ state: 'done', bytes: 2, total: 2 })
  })
}))

it('reads the host attachment after Android evicts its private copy even with a completed public save', async () => {
  let sharer: FileSharer
  function Probe() {
    sharer = useFileSharer()!
    return null
  }
  let tree: ReactTestRenderer
  await act(async () => {
    tree = create(createElement(Probe))
  })
  const path = '/tmp/agent-session-attachments/11111111-2222-3333-4444-555555555555/clip.mp4'
  expect((await sharer!.status?.(path))?.state).toBe('done')
  const reader = savedMediaReader(
    sharer!.readSavedMedia,
    async (request) => ({ path: request.path, contentBase64: 'YWI=' }),
    () => true,
    false
  )
  expect(await reader.read({ path, offset: 0, length: 2 })).toEqual({ path, contentBase64: 'YWI=' })
  expect(reader.fromCache()).toBe(false)
  act(() => tree.unmount())
})
