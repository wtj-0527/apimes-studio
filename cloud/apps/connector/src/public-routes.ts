// Every address the public gateway must pass on to this service. The gateway names each one, so a route
// missing from it answers 404 there and never arrives: add it here and to deploy/nginx-routes.conf, and
// have it live on the gateway before the app calls it.
import {
  CONNECTOR_PATHS,
  CONNECTOR_WAKE_PATH,
  WEBHOOK_ROUTE_ROOTS
} from '@apimes-cloud/connector-contract'
import { TELEGRAM_PAIRINGS, TELEGRAM_WEBHOOK } from './telegram.js'

export type PublicRoute = {
  methods: readonly ('GET' | 'POST' | 'PUT' | 'DELETE')[]
  /** Matched whole against the decoded path, as the gateway matches it. */
  path: string
  /** The largest body it takes, in nginx's units; absent for one that takes none. */
  body?: '64k' | '256k' | '1m'
  /** Seconds an answer may be held back; absent for one answered at once. */
  holds?: number
  webSocket?: true
  /** Its URL carries a key or an authorization code: never in the access log. */
  unlogged?: true
}

const ID = '[A-Za-z0-9_-]{1,128}'
// A device id, or a device's public key: base64, whose slash the gateway has already decoded.
const DEVICE = '[A-Za-z0-9+/=_-]{1,128}'
const HOOK = 'wh_[A-Za-z0-9]{16}'
const CALL = 'call_[A-Za-z0-9]{20}'
const { hello, poll, acks, actions, bots, github, shares, computers } = CONNECTOR_PATHS
const { hooks, calls } = WEBHOOK_ROUTE_ROOTS

export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  { methods: ['PUT'], path: hello, body: '1m' },
  { methods: ['POST'], path: poll, body: '64k', holds: 65 },
  { methods: ['POST'], path: acks, body: '1m' },
  { methods: ['POST'], path: actions, body: '1m' },
  { methods: ['GET'], path: CONNECTOR_WAKE_PATH, webSocket: true },

  { methods: ['PUT'], path: `${bots}/${ID}/shares/${ID}/offer`, body: '64k' },
  { methods: ['PUT', 'DELETE'], path: `${bots}/${ID}/shares/${ID}/devices/${DEVICE}`, body: '64k' },
  { methods: ['GET'], path: `${shares}/mine`, holds: 15 },
  { methods: ['POST'], path: `${shares}/permits`, body: '64k' },
  { methods: ['POST'], path: `${shares}/${ID}/(?:accept|decline)`, body: '64k' },
  { methods: ['GET', 'POST'], path: `${shares}/${ID}/messages`, body: '1m' },

  { methods: ['GET'], path: computers },
  { methods: ['PUT', 'DELETE'], path: `${computers}/this`, body: '64k' },
  { methods: ['POST'], path: `${computers}/${ID}/open`, body: '64k' },
  { methods: ['GET', 'PUT'], path: `${computers}/opens/${ID}`, body: '64k', holds: 15 },

  { methods: ['POST'], path: `${github}/webhook`, body: '1m' },
  { methods: ['GET'], path: `${github}/callback`, unlogged: true },
  { methods: ['GET'], path: `${github}/(?:state|users)` },
  { methods: ['POST'], path: `${github}/connect(?:/redeem)?`, body: '64k' },
  { methods: ['PUT'], path: `${github}/(?:repository-rule|default-bot)`, body: '64k' },
  { methods: ['DELETE'], path: `${github}/link` },

  { methods: ['POST'], path: `/hooks/${HOOK}(?:/[A-Za-z0-9_-]{1,128})?`, body: '1m', unlogged: true },
  { methods: ['GET', 'POST'], path: hooks, body: '64k' },
  { methods: ['GET', 'DELETE'], path: `${hooks}/${HOOK}` },
  { methods: ['PUT'], path: `${hooks}/${HOOK}/(?:state|secret)`, body: '64k' },
  { methods: ['POST'], path: `${hooks}/${HOOK}/(?:reveal|rotate|sample)`, body: '64k' },
  { methods: ['GET'], path: `${hooks}/${HOOK}/calls` },
  { methods: ['GET'], path: `${calls}/${CALL}/envelope` },
  { methods: ['POST'], path: `${calls}/${CALL}/start`, body: '64k' },

  { methods: ['POST'], path: TELEGRAM_WEBHOOK, body: '256k' },
  { methods: ['POST'], path: TELEGRAM_PAIRINGS, body: '64k' },
  { methods: ['GET'], path: `${TELEGRAM_PAIRINGS}/[0-9a-f]{10}` }
]

/** Never on the gateway: this machine's own. */
export const PRIVATE_PATHS = ['/metrics', '/internal/'] as const

/** As nginx reads a URL before its locations: no query, decoded, slashes merged. */
function gatewayPath(url: string): string {
  const raw = url.split('?')[0] ?? ''
  try {
    return decodeURIComponent(raw).replace(/\/{2,}/g, '/')
  } catch {
    return raw
  }
}

/** Whether the gateway passes the request on, once it has every route above. */
export function isPublicRoute(method: string, url: string): boolean {
  const path = gatewayPath(url)
  return PUBLIC_ROUTES.some(
    (route) =>
      route.methods.some((taken) => taken === method) && new RegExp(`^${route.path}$`).test(path)
  )
}

/** The route's nginx location. The path is quoted: nginx ends a bare one at its first brace. */
export function nginxLocation(route: PublicRoute): string {
  const { methods, path, body, holds, webSocket, unlogged } = route
  if (webSocket) {
    return [
      `location = ${path} {`,
      '    proxy_pass http://127.0.0.1:8787;',
      '    proxy_http_version 1.1;',
      '    proxy_set_header Upgrade $http_upgrade;',
      '    proxy_set_header Connection "upgrade";',
      '    proxy_set_header X-Real-IP $remote_addr;',
      '    proxy_read_timeout 1h;',
      '    proxy_send_timeout 1h;',
      '    access_log off;',
      '}'
    ].join('\n')
  }
  return [
    `location ~ "^${path}$" {`,
    `    limit_except ${methods.join(' ')} { deny all; }`,
    `    client_max_body_size ${body ?? '1k'};`,
    '    proxy_http_version 1.1;',
    '    proxy_set_header Host $host;',
    '    proxy_set_header X-Real-IP $remote_addr;',
    `    proxy_read_timeout ${holds ? 85 : 30}s;`,
    ...(unlogged ? ['    access_log off;'] : []),
    '    proxy_pass http://127.0.0.1:8787;',
    '}'
  ].join('\n')
}
