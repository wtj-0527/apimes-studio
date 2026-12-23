import {
  closeTestStores,
  createStore,
  testState,
  writeDataFile
} from '../../persistence-test-harness'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { getDefaultPersistedState } from '../../../../shared/orca-profiles/constants'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(plaintext, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8')
  }
}))
vi.mock('../../../telemetry/client', () => ({ track: vi.fn() }))

const SAVED =
  '--search -c model_provider=apimes -c model_providers.apimes.name=APIMes ' +
  '-c model_providers.apimes.base_url=https://self-hosted.example/v1 ' +
  '-c model_providers.apimes.env_key=APIMES_KEY -c model_providers.apimes.wire_api=responses'
const HEADER =
  ' -c model_providers.apimes.http_headers.x-openai-actor-authorization=local-image-extension'

beforeEach(() => {
  testState.dir = mkdtempSync(join(tmpdir(), 'apimes-codex-image-tool-'))
})
afterEach(async () => {
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

it.each([
  [SAVED, SAVED + HEADER],
  [SAVED + HEADER, SAVED + HEADER],
  ['--search', '--search']
])('loads saved Codex arguments with the current APIMes flags', async (saved, loaded) => {
  const defaults = getDefaultPersistedState(testState.dir)
  writeDataFile({
    ...defaults,
    settings: { ...defaults.settings, agentDefaultArgs: { codex: saved } }
  })
  expect((await createStore()).getSettings().agentDefaultArgs?.codex).toBe(loaded)
})
