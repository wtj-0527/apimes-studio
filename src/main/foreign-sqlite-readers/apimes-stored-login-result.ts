// APIMes fork layer: the worker's answer to "does this CLI database hold a sign-in" (readers/apimes-stored-login.ts).
export type ApimesStoredLoginRead = { status: 'found' | 'missing' | 'unreadable' }

export function parseApimesStoredLogin(value: unknown): ApimesStoredLoginRead {
  const status =
    typeof value === 'object' && value !== null && 'status' in value ? value.status : undefined
  return status === 'found' || status === 'missing' ? { status } : { status: 'unreadable' }
}

export function apimesStoredLoginUnreadable(): ApimesStoredLoginRead {
  return { status: 'unreadable' }
}
