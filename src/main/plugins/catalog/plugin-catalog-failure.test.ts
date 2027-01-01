import { afterEach, expect, it, vi } from 'vitest'
import {
  catalogFailure,
  catalogFailureLine,
  classifyCatalogFailure
} from './plugin-catalog-failure'

afterEach(() => vi.restoreAllMocks())

const gitError = (stderr: string): Error =>
  Object.assign(new Error(`Command failed: git clone https://git.test/a/timeout.git\n${stderr}`), {
    stderr
  })
const SSH_TRAILER = '\r\nfatal: Could not read from remote repository.\n'

// Git's and curl's own wording on macOS, Linux and Windows (schannel).
it.each([
  [
    "fatal: unable to access 'https://git.test/a/b.git/': Could not resolve host: git.test",
    'unreachable'
  ],
  [
    "fatal: unable to access 'https://git.test/a/b.git/': schannel: next InitializeSecurityContext failed: CRYPT_E_NO_REVOCATION_CHECK (0x80092012)",
    'unreachable'
  ],
  [
    "fatal: unable to access 'https://git.test/a/b.git/': CONNECT tunnel failed, response 407",
    'unreachable'
  ],
  [
    "fatal: unable to access 'https://git.test/a/b.git/': The requested URL returned error: 503",
    'unreachable'
  ],
  [`Connection closed by 192.0.2.1 port 22${SSH_TRAILER}`, 'unreachable'],
  [
    "fatal: unable to access 'https://git.test/a/b.git/': The requested URL returned error: 403",
    'access_denied'
  ],
  [
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
    'access_denied'
  ],
  [`git@git.test: Permission denied (publickey).${SSH_TRAILER}`, 'access_denied'],
  // GitHub's answer for a private repository the signed-in account can't see.
  [
    "remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found",
    'access_denied'
  ],
  [`ERROR: Repository not found.${SSH_TRAILER}`, 'access_denied'],
  ['fatal: Remote branch nope not found in upstream origin', 'not_found'],
  ['fatal: something new', 'failed']
])('reads %s as %s', (stderr, code) => {
  expect(classifyCatalogFailure(gitError(stderr))).toBe(`plugin_catalog_${code}`)
})

it.each([
  ['https://git.test/a%3Ftoken%3Ds3cret', 'https://git.test/a'],
  ['https://git.test/a%3ftoken=s3cret&x=1', 'https://git.test/a'],
  ['https://git.test/a%253Ftoken%253Ds3cret', 'https://git.test/a'],
  ['https://git.test/a%23s3cret', 'https://git.test/a'],
  ['https://git.test/a?%74oken=s3cret', 'https://git.test/a'],
  ['ann@[::1]:a/b.git', '[::1]:a/b.git'],
  ['ssh://ann@[::1]:22/a/b.git', 'ssh://[::1]:22/a/b.git'],
  ['ann@::1: Permission denied (publickey).', '::1: Permission denied (publickey).']
])('logs %s as %s', (text, line) => {
  expect(catalogFailureLine(text)).toBe(line)
})

it('keeps sign-ins and query strings out of the log and the error it passes on', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const error = catalogFailure(
    'https://git.test/a/b.git',
    gitError(
      "fatal: unable to access 'https://ann:hunter2@git.test/a/b.git?private_token=s3cret#x': Could not resolve host: git.test"
    )
  )
  const line =
    "fatal: unable to access 'https://git.test/a/b.git': Could not resolve host: git.test"
  expect(error.message).toBe(`${line}: plugin_catalog_unreachable`)
  expect(warn.mock.calls).toEqual([
    [
      '[plugins] catalog refresh failed: plugin_catalog_unreachable',
      { catalog: 'https://git.test/a/b.git', detail: line }
    ]
  ])
})
