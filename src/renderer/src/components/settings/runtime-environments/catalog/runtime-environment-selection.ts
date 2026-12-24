export const LOCAL_RUNTIME_VALUE = '__local__'
export const NO_RUNTIME_VALUE = '__none__'

export function defaultEnvironmentId(value: string, allowLocalRuntime: boolean) {
  return allowLocalRuntime && value === LOCAL_RUNTIME_VALUE ? null : value
}
