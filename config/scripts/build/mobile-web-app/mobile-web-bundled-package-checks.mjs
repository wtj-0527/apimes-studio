// esbuild keeps a whole namespace used as a value: `import { z }` or `z.core` ships ~200 KB of zod locale tables.
const ZOD_LOCALE_TABLE_INPUT = /\/zod\/v4\/locales\/(?!en\.js$)[^/]+$/

export function assertNoZodLocaleTables(metafile) {
  const leaked = Object.values(metafile.outputs).flatMap(({ inputs }) =>
    Object.entries(inputs)
      .filter(
        ([input, { bytesInOutput }]) => bytesInOutput > 0 && ZOD_LOCALE_TABLE_INPUT.test(input)
      )
      .map(([input]) => input)
  )
  if (leaked.length > 0) {
    throw new Error(
      `[build-mobile-web-app-bundle] ${String(leaked.length)} zod locale tables reached the page (${leaked[0]}, …); ` +
        "use `import * as z from 'zod'`, and import nested namespaces like `z.core` directly"
    )
  }
}

const REACT_PACKAGE_INPUT = /^((?:.*\/)?node_modules\/(react|react-dom))\//

// Hooks run only through the React copy that react-dom renders with; any other copy throws on its first hook.
export function assertOneReact(metafile) {
  const copies = { react: new Set(), 'react-dom': new Set() }
  for (const { inputs } of Object.values(metafile.outputs)) {
    for (const input of Object.keys(inputs)) {
      const [, directory, name] = REACT_PACKAGE_INPUT.exec(input) ?? []
      if (directory) {
        copies[name].add(directory)
      }
    }
  }
  for (const [name, directories] of Object.entries(copies)) {
    if (directories.size !== 1) {
      throw new Error(
        `[build-mobile-web-app-bundle] the page must carry one copy of ${name}, found ` +
          `${String(directories.size)}: ${[...directories].join(', ')}`
      )
    }
  }
}
