export type RustPtyHostEndpoint = {
  socketPath: string
  tokenPath: string
  pidPath: string
}
export type RustPtyHostLaunchSpec = {
  program: string
  args: string[]
  env?: NodeJS.ProcessEnv
}
