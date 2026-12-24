import { spawnSync } from 'node:child_process'

/**
 * Makes sure a rustup-managed toolchain has the standard library for `target`.
 * Returns false when rustup is unavailable or the install fails, so callers keep
 * their existing cargo-failure handling instead of throwing here.
 * Pass the crate directory as `cwd` so rustup resolves the same toolchain cargo will.
 */
export function ensureRustupTarget(target, { cwd, spawn = spawnSync } = {}) {
  const installed = spawn('rustup', ['target', 'list', '--installed'], { cwd, encoding: 'utf8' })
  if (installed.status !== 0) {
    return false
  }
  if (
    installed.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .includes(target)
  ) {
    return true
  }
  for (let attempt = 1; attempt <= 3; attempt++) {
    const result = spawn('rustup', ['target', 'add', target], { cwd, stdio: 'inherit' })
    if (result.status === 0) {
      return true
    }
    if (result.error || result.signal || attempt === 3) {
      break
    }
    console.warn(`rustup target add ${target} failed (attempt ${attempt}/3), retrying`)
  }
  return false
}
