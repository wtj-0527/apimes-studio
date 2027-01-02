export function sharedAgentChatHref(
  hostId: string,
  environmentId: string,
  sessionId: string,
  title?: string
) {
  const path = `/h/${encodeURIComponent(hostId)}/shared/${encodeURIComponent(environmentId)}/${encodeURIComponent(sessionId)}`
  return title ? `${path}?title=${encodeURIComponent(title)}` : path
}
