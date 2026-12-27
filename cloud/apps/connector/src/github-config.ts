import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
// A comma-separated allow list; unset is none.
const list = (item: RegExp) =>
  z
    .string()
    .optional()
    .transform((value) => (value ?? '').split(',').map((part) => part.trim()).filter(Boolean))
    .pipe(z.array(z.string().regex(item)))

export type GitHubConfig = {
  appId: string
  slug: string
  clientId: string
  clientSecret: string
  previous?: { secret: string; until: number }
  secret: string
  pem: string
  origin: string
  returnScheme?: 'apimes-studio' | 'orca'
  /** The login people @mention to ask a bot, without its @; unset, only `/<slug>` asks. */
  mention?: string
  /** `/actions`, when on: the only repositories and bots that may write, by numeric id and bot id. */
  actions?: { writeRepos: readonly string[]; writeBots: readonly string[] }
  /** The rest of GitHub's events (github-events.ts); off, only the ones sent before. */
  github4?: boolean
  request?: typeof fetch
}

export function githubConfig(): GitHubConfig | undefined {
  if (process.env.CONNECTOR_GITHUB_ENABLED !== '1') {
    return
  }
  const env = z
    .object({
      GITHUB_APP_ID: z.string().regex(/^[1-9]\d*$/),
      GITHUB_APP_SLUG: z.string().regex(/^[a-z0-9-]+$/),
      GITHUB_CLIENT_ID: z.string().min(1),
      GITHUB_CLIENT_SECRET: z.string().min(1),
      GITHUB_WEBHOOK_SECRET: z.string().min(32),
      GITHUB_APP_PEM: z.string().min(1).optional(),
      CREDENTIALS_DIRECTORY: z.string().min(1).optional(),
      GITHUB_PREVIOUS_SECRET: z.string().min(32).optional(),
      GITHUB_PREVIOUS_UNTIL: z.iso.datetime().optional(),
      CONNECTOR_RETURN_SCHEME: z.enum(['apimes-studio', 'orca']).optional(),
      CONNECTOR_PUBLIC_ORIGIN: z.literal('https://connector.apimes.com'),
      CONNECTOR_GITHUB_ACTIONS_ENABLED: z.enum(['0', '1']).optional(),
      CONNECTOR_GITHUB4_ENABLED: z.enum(['0', '1']).optional(),
      // The name people @mention to ask a bot (`@apimes-bot …`); unset, only `/<slug>` asks.
      CONNECTOR_GITHUB_MENTION: z
        .string()
        .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/)
        .optional(),
      CONNECTOR_GITHUB_WRITE_REPOS: list(/^[1-9]\d*$/),
      CONNECTOR_GITHUB_WRITE_BOTS: list(/^[\w-]{1,128}$/)
    })
    .parse(process.env)
  const file = env.CREDENTIALS_DIRECTORY
    ? join(env.CREDENTIALS_DIRECTORY, 'github-app.pem')
    : env.GITHUB_APP_PEM
  if (!file) {
    throw new Error('Missing GitHub App PEM')
  }
  const until = Date.parse(env.GITHUB_PREVIOUS_UNTIL ?? '')
  if (env.GITHUB_PREVIOUS_SECRET && (!until || until > Date.now() + 900000)) {
    throw new Error('Invalid rotation window')
  }
  return {
    previous: env.GITHUB_PREVIOUS_SECRET
      ? { secret: env.GITHUB_PREVIOUS_SECRET, until }
      : undefined,
    appId: env.GITHUB_APP_ID,
    slug: env.GITHUB_APP_SLUG,
    clientId: env.GITHUB_CLIENT_ID,
    clientSecret: env.GITHUB_CLIENT_SECRET,
    secret: env.GITHUB_WEBHOOK_SECRET,
    pem: readFileSync(file, 'utf8'),
    returnScheme: env.CONNECTOR_RETURN_SCHEME,
    origin: env.CONNECTOR_PUBLIC_ORIGIN,
    github4: env.CONNECTOR_GITHUB4_ENABLED === '1',
    ...(env.CONNECTOR_GITHUB_MENTION ? { mention: env.CONNECTOR_GITHUB_MENTION } : {}),
    ...(env.CONNECTOR_GITHUB_ACTIONS_ENABLED === '1'
      ? {
          actions: {
            writeRepos: env.CONNECTOR_GITHUB_WRITE_REPOS,
            writeBots: env.CONNECTOR_GITHUB_WRITE_BOTS
          }
        }
      : {})
  }
}
