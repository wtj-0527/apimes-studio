export class RelayStoreError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}
