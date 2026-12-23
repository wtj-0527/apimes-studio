import type { TerminalScopeRuntime } from './terminal-scopes'
export type ProviderOwnerScopeRuntime = Pick<
  TerminalScopeRuntime,
  'slice' | 'systemdRun' | 'envBinary' | 'noExpandEnvironment' | 'launchId'
> & {
  managerRuntimeDir: string | null
  sliceCgroupPath?: string
}
export type AppProviderScopeDeps = {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  uid?: number
  canonicalRuntimeDir?: string | null
  readDaemonScopeUnit: () => Promise<string | null>
  sliceExists?: (path: string) => Promise<boolean>
  findExecutable?: (name: string) => Promise<string | null>
  supportsNoExpandEnvironment?: (systemdRun: string) => Promise<boolean | null>
  resolveManagerRuntimeDir?: (
    env: NodeJS.ProcessEnv,
    canonicalDir: string | null
  ) => Promise<string | null>
}
