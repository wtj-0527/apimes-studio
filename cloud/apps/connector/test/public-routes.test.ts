// The gateway names every address it passes on. One missing from it left shared agents disconnected.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import {
  CONNECTOR_PATHS,
  WEBHOOK_OPERATIONS,
  WEBHOOK_ROUTES
} from '@apimes-cloud/connector-contract'
import { isPublicRoute, nginxLocation, PRIVATE_PATHS, PUBLIC_ROUTES } from '../src/public-routes.js'

// In the contract the apps share, but not answered by this service.
const NOT_SERVED = new Set([
  'events',
  'replies',
  'itemAsks',
  'slackGrants',
  'botPages',
  'linear',
  'slack',
  'discord',
  'accessRequests',
  'links'
])

it('has the nginx example name exactly the registered routes', () => {
  const file = readFileSync(new URL('../deploy/nginx-routes.conf', import.meta.url), 'utf8')
  const locations = file.slice(file.indexOf('\nlocation ') + 1)
  expect(locations).toBe(`${PUBLIC_ROUTES.map(nginxLocation).join('\n\n')}\n`)
})

it('registers every contract path, or lists it as not served', () => {
  const unregistered = Object.entries(CONNECTOR_PATHS).filter(
    ([name, path]) => !NOT_SERVED.has(name) && !PUBLIC_ROUTES.some((route) => route.path.startsWith(path))
  )
  expect(unregistered).toEqual([])
  for (const { method, route } of Object.values(WEBHOOK_OPERATIONS)) {
    const at = WEBHOOK_ROUTES[route]
    const id = route === 'envelope' || route === 'start' ? `call_${'a'.repeat(20)}` : `wh_${'a'.repeat(16)}`
    expect([method, route, isPublicRoute(method, typeof at === 'string' ? at : at(id))]).toEqual([
      method,
      route,
      true
    ])
  }
})

it('passes a device named by its public key, and only the methods and paths it names', () => {
  const share = '/v1/connector/bots/bot-1/shares/share-1'
  const key = encodeURIComponent(`+/${'A'.repeat(41)}=`)
  expect(isPublicRoute('PUT', `${share}/offer`)).toBe(true)
  expect(isPublicRoute('DELETE', `${share}/devices/${key}`)).toBe(true)
  expect(isPublicRoute('GET', `${share}/offer`)).toBe(false)
  expect(isPublicRoute('PUT', `${share}/offer/more`)).toBe(false)
  expect(isPublicRoute('PUT', '/v1/connector/bots/a.b/shares/share-1/offer')).toBe(false)
  for (const path of [...PRIVATE_PATHS, '/internal/test/enqueue']) {
    expect(['GET', 'POST'].some((method) => isPublicRoute(method, path))).toBe(false)
  }
})
