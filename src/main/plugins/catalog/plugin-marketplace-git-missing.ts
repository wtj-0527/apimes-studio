import { win32 } from 'node:path'
import { isMissingCommandBinaryError } from '../../git/command-runner/process-capture/exec-error'

export function isMissingCatalogGit(error: unknown): boolean {
  if (!(error instanceof Error) || !isMissingCommandBinaryError(error)) {
    return false
  }
  const { syscall = '' }: NodeJS.ErrnoException = error
  // A missing cwd retains the spawn fields but the Git runner replaces its message.
  return (
    error.message === `${syscall} ENOENT` &&
    /^git(?:\.exe)?$/i.test(win32.basename(syscall.slice('spawn '.length)))
  )
}
