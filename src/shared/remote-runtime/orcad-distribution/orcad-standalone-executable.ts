/** Standalone compiled `orcad` executable names used by zero-Node distribution slots. */
export const APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE = 'apimes-studiod'
export const APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE = 'apimes-studiod.exe'

export function orcadStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE
    : APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE
}
