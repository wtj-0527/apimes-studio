import { LEGACY_CODEX_PROVIDER_ID } from '../../shared/apimes/apimes-legacy-names'
import { providerModelId } from '../../shared/apimes/apimes/apimes-model-route'
import { extractString } from '../../shared/text/trimmed-string'

// thread/fork does not inherit the parent's model; without one the copy is saved and
// later resumed on the config default. Let Codex replace a retired provider at fork time.
export function codexForkModelOverrides(
  selectedModel: string | undefined,
  sourceThread: Record<string, unknown> | null | undefined
): { model?: string; modelProvider?: string } {
  const model = extractString(selectedModel) ?? extractString(sourceThread?.model)
  const modelProvider = extractString(sourceThread?.modelProvider)
  return model
    ? {
        model: providerModelId(model),
        ...(modelProvider && modelProvider !== LEGACY_CODEX_PROVIDER_ID ? { modelProvider } : {})
      }
    : {}
}
