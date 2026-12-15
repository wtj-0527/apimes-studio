/** Doubao streaming ASR 2.0 billing plans; the resource id picks which one a request is charged to. */
export const DOUBAO_SPEECH_RESOURCE_IDS = [
  'volc.seedasr.sauc.duration',
  'volc.seedasr.sauc.concurrent'
] as const

export type DoubaoSpeechResourceId = (typeof DOUBAO_SPEECH_RESOURCE_IDS)[number]

export const DEFAULT_DOUBAO_SPEECH_RESOURCE_ID: DoubaoSpeechResourceId =
  'volc.seedasr.sauc.duration'

export function isDoubaoSpeechResourceId(value: unknown): value is DoubaoSpeechResourceId {
  return DOUBAO_SPEECH_RESOURCE_IDS.some((id) => id === value)
}
