const fs = require('node:fs')
const path = require('node:path')
const paths = require('../../src/components/icons/agent-brand-paths.json')

module.exports = function shareAgentAssets(dir) {
  const assets = 'ShareAgents.xcassets'
  const root = path.join(dir, assets)
  const info = { version: 1, author: 'xcode' }
  fs.mkdirSync(root, { recursive: true })
  fs.writeFileSync(path.join(root, 'Contents.json'), JSON.stringify({ info }))
  for (const [agent, d] of Object.entries(paths)) {
    const folder = path.join(root, `agent-${agent}.imageset`)
    fs.mkdirSync(folder, { recursive: true })
    const filename = agent + '.svg'
    const template = agent === 'codex'
    fs.writeFileSync(
      path.join(folder, filename),
      `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="${d}" fill="${template ? 'black' : '#D97757'}" fill-rule="${template ? 'evenodd' : 'nonzero'}"/></svg>`
    )
    fs.writeFileSync(
      path.join(folder, 'Contents.json'),
      JSON.stringify({
        info,
        images: [{ filename, idiom: 'universal' }],
        properties: {
          'preserves-vector-representation': true,
          'template-rendering-intent': template ? 'template' : 'original'
        }
      })
    )
  }
  const source = path.join(__dirname, '../../../src/shared/agent-icons')
  const files = fs.readdirSync(source).filter((file) => file.endsWith('.png'))
  for (const file of files) {
    fs.copyFileSync(path.join(source, file), path.join(dir, 'agent-' + file))
  }
  return [assets, ...files.map((file) => 'agent-' + file)]
}
