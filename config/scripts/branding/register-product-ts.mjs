import { existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { fileURLToPath } from 'node:url'

// The product's TS sources import each other without extensions.
registerHooks({
  resolve(name, context, next) {
    if (/^\.\.?\//.test(name) && context.parentURL?.endsWith('.ts')) {
      // The CLI compiles to CommonJS, where the sources may not write this attribute themselves.
      if (name.endsWith('.json')) {
        return { ...next(name, context), importAttributes: { type: 'json' } }
      }
      const path = fileURLToPath(new URL(name, context.parentURL))
      if (!existsSync(path) && existsSync(`${path}.ts`)) {
        return next(`${name}.ts`, context)
      }
    }
    return next(name, context)
  }
})
