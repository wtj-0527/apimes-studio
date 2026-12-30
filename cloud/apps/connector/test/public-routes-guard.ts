// Fails any test whose request this service answered on an address the public gateway doesn't pass on:
// such a route works here and answers 404 to every real app.
import { ServerResponse } from 'node:http'
import { afterEach } from 'vitest'
import { isPublicRoute } from '../src/public-routes.js'

const OURS = /^\/(?:v1\/(?:connector|shares|computers|telegram)|hooks)(?:[/?]|$)/
const missing = new Set<string>()
const { writeHead } = ServerResponse.prototype

ServerResponse.prototype.writeHead = function (this: ServerResponse, ...args: never[]) {
  const { method = '', url = '' } = this.req
  if (Number(args[0]) < 400 && OURS.test(url) && !isPublicRoute(method, url)) {
    missing.add(`${method} ${url.split('?')[0]}`)
  }
  return Reflect.apply(writeHead, this, args)
} as typeof writeHead

afterEach(() => {
  const found = [...missing]
  missing.clear()
  if (found.length > 0) {
    throw new Error(`Add to src/public-routes.ts and deploy/nginx-routes.conf: ${found.join(', ')}`)
  }
})
