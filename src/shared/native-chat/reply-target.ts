export function isReplyTarget(id: unknown): id is string {
  return typeof id === 'string' && id.length <= 512 && id.trim().length > 0
}
