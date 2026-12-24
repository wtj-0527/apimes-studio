import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

// The product's TS sources import each other without extensions.
registerHooks({
  resolve(name, context, next) {
    if (/^\.\.?\//.test(name) && context.parentURL?.endsWith('.ts')) {
      const path = fileURLToPath(new URL(name, context.parentURL))
      if (!existsSync(path) && existsSync(`${path}.ts`)) {
        return next(`${name}.ts`, context)
      }
    }
    return next(name, context)
  }
})
