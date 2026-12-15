import { rejectUnauthorizedDoubaoKey } from './doubao-transcription-session'
import { createEncryptedApiKeyFileStore } from '../credentials/encrypted-api-key-file-store'
import { savedCredentialUnreadable } from '../credentials/saved-credential-readability'
import type {
  DoubaoSpeechProvider,
  DoubaoSpeechProviderSummary
} from '../../shared/speech/speech-types'
import {
  DEFAULT_DOUBAO_SPEECH_RESOURCE_ID,
  isDoubaoSpeechResourceId
} from '../../shared/speech/doubao-speech-resource'

const store = createEncryptedApiKeyFileStore({
  fileName: 'doubao-speech-provider.enc',
  envelopePrefix: 'orca-doubao-speech:v1:',
  providerLabel: 'Doubao speech provider',
  logScope: 'speech'
})

export const hasDoubaoSpeechProvider = store.has
export const clearDoubaoSpeechProvider = store.clear
export const doubaoSpeechProviderEnvelopeFile = store.envelopeFile

export async function readDoubaoSpeechProvider(): Promise<DoubaoSpeechProvider | null> {
  // The store caches what it read; another process (desktop vs orca serve) may have removed the file since.
  const raw = (await store.has()) ? await store.read() : null
  if (raw === null) {
    return null
  }
  const parsed: { apiKey?: unknown; resourceId?: unknown } = JSON.parse(raw)
  return {
    apiKey: typeof parsed.apiKey === 'string' ? parsed.apiKey : '',
    resourceId: isDoubaoSpeechResourceId(parsed.resourceId)
      ? parsed.resourceId
      : DEFAULT_DOUBAO_SPEECH_RESOURCE_ID
  }
}

/** Headless hosts may not open a desktop-sealed file; checks the disk quietly, since readiness is polled. */
export async function canReadDoubaoSpeechProvider(): Promise<boolean> {
  return (
    (await store.has()) && (await savedCredentialUnreadable(store.envelopeFile())) === undefined
  )
}

export async function summarizeDoubaoSpeechProvider(): Promise<DoubaoSpeechProviderSummary | null> {
  const provider = await readDoubaoSpeechProvider()
  return provider ? { resourceId: provider.resourceId } : null
}

/** A blank key keeps the saved one, so the plan can change without re-entering it. */
export async function resolveDoubaoSpeechProviderInput(
  input: Partial<DoubaoSpeechProvider>
): Promise<DoubaoSpeechProvider> {
  const resourceId = isDoubaoSpeechResourceId(input.resourceId)
    ? input.resourceId
    : DEFAULT_DOUBAO_SPEECH_RESOURCE_ID
  const typed = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
  const apiKey = typed || (await readDoubaoSpeechProvider().catch(() => null))?.apiKey || ''
  if (!apiKey) {
    throw new Error('Doubao API key is required')
  }
  return { apiKey, resourceId }
}

/** Checks the key with Doubao before sealing it. */
export async function saveVerifiedDoubaoSpeechProvider(
  input: Partial<DoubaoSpeechProvider>
): Promise<void> {
  const provider = await resolveDoubaoSpeechProviderInput(input)
  await rejectUnauthorizedDoubaoKey(provider)
  await saveDoubaoSpeechProvider(provider)
}

export async function saveDoubaoSpeechProvider(provider: DoubaoSpeechProvider): Promise<void> {
  await store.save(JSON.stringify(provider))
}
