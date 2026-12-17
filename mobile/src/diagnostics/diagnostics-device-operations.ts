export interface DiagnosticsDeviceOperations {
  report(): Promise<{ report: string }>
}
