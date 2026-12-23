const { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } = require('node:fs')
const { dirname, join, relative, resolve } = require('node:path')
const ts = require('typescript-api')

const stageDir = '.tmp/apimes-cli'

function outputName(name) {
  return name.replace(/\borca(d?)\b/gi, (_, daemon) =>
    daemon ? 'apimes-studiod' : 'apimes-studio'
  )
}

// Change only relative module loads. Capability strings, plugin imports and AOT source paths stay intact.
function rewriteImports(source, file, modules) {
  if (!/orca/i.test(source)) {
    return source
  }
  const imports = ts.preProcessFile(source, true, true).importedFiles
  for (const { fileName, pos, end } of imports.toReversed()) {
    if (!fileName.startsWith('.') || outputName(fileName) === fileName) {
      continue
    }
    const target = resolve(dirname(file), fileName)
    if (
      !modules.has(target) &&
      !modules.has(`${target}.js`) &&
      !modules.has(join(target, 'index.js'))
    ) {
      continue
    }
    if (source.slice(pos + 1, end + 1) !== fileName) {
      throw new Error(`Unexpected module specifier in ${file}: ${fileName}`)
    }
    source = source.slice(0, pos + 1) + outputName(fileName) + source.slice(end + 1)
  }
  return source
}

function stageCli(root) {
  const out = join(root, 'out')
  const stage = join(root, stageDir)
  const modules = new Map()
  for (const dir of ['cli', 'shared']) {
    const base = join(out, dir)
    for (const entry of readdirSync(base, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.(js|json)$/.test(entry.name) || entry.name.endsWith('.test.js')) {
        continue
      }
      const file = join(entry.parentPath, entry.name)
      modules.set(file, join(stage, outputName(relative(out, file))))
    }
  }
  rmSync(stage, { recursive: true, force: true })
  for (const [file, dest] of modules) {
    const source = readFileSync(file, 'utf8')
    mkdirSync(dirname(dest), { recursive: true })
    writeFileSync(dest, file.endsWith('.js') ? rewriteImports(source, file, modules) : source, {
      flag: 'wx'
    })
  }
}

module.exports = { stageCli, stageDir }
