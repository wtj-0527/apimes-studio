/** Standalone compiled `orcad` executable names used by zero-Node distribution slots. */
export const APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE = 'orcad'
export const APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE = 'orcad.exe'

export function orcadStandaloneExecutable(target: string): string {
  return target === 'win32' || target.startsWith('win32-')
    ? APIMES_DAEMON_STANDALONE_WINDOWS_EXECUTABLE
    : APIMES_DAEMON_STANDALONE_POSIX_EXECUTABLE
}
