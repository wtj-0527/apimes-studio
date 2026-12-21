import { fileShareParamsSchema } from '../../mobile-web-shell/bridge/native-capabilities/bridge-native-verbs'

export function needsAttachmentSaveUpdate(reason: string, params: unknown): boolean {
  if (reason !== 'native_verb_params') {
    return false
  }
  const parsed = fileShareParamsSchema.safeParse(params)
  // An older shell knows neither attachment saves nor a workspace file's save.
  return parsed.success && ('attachmentPath' in parsed.data || 'save' in parsed.data)
}
