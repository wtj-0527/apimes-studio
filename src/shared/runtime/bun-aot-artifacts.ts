export const BUN_RUNTIME_NAME = 'apimes-studio-runtime'
export const DAEMON_JIT_RUNTIME_NAME = 'apimes-studio-daemon-runtime'

export function bunRuntimeFilename(platform: string): string {
  return BUN_RUNTIME_NAME + (platform === 'win32' ? '.exe' : '')
}

export function bunRuntimeAsset(platform: string, arch: string): string {
  return `${BUN_RUNTIME_NAME}-${platform}-${arch}${platform === 'win32' ? '.exe' : ''}`
}
