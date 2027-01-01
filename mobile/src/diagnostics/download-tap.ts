type DownloadTapStage =
  | 'received'
  | 'invalid-source'
  | 'no-source'
  | 'unknown-host'
  | 'credentials'
  | 'message'
  | 'chat'
  | 'host'

let lastTap: string | undefined

export function recordDownloadTap(stage: DownloadTapStage): void {
  lastTap = `Download tap ${Date.now()} ${stage}`
}

export function downloadTapDiagnostic(): string | undefined {
  return lastTap
}
