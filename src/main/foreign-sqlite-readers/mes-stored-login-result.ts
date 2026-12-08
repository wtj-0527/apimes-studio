// Mes fork layer: the worker's answer to "does this CLI database hold a sign-in" (readers/mes-stored-login.ts).
export type MesStoredLoginRead = { status: 'found' | 'missing' | 'unreadable' }

export function parseMesStoredLogin(value: unknown): MesStoredLoginRead {
  const status =
    typeof value === 'object' && value !== null && 'status' in value ? value.status : undefined
  return status === 'found' || status === 'missing' ? { status } : { status: 'unreadable' }
}

export function mesStoredLoginUnreadable(): MesStoredLoginRead {
  return { status: 'unreadable' }
}
