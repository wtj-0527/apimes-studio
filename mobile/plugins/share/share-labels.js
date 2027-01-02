const fs = require('node:fs')
const path = require('node:path')
const limits = require('../../../src/shared/agent-session/chat-upload-limits.json')
const extra = require('./extension-labels.json')

module.exports = function buildShareLabels() {
  const labels = {}
  for (const [locale, extension] of Object.entries(extra)) {
    const file = path.join(__dirname, '../../src/i18n/locales', `${locale}.json`)
    const all = JSON.parse(fs.readFileSync(file, 'utf8'))
    const catalog = all.incomingShare
    if (!catalog) {
      throw new Error(`Missing share translation for ${locale}`)
    }
    labels[locale] = {
      ...catalog,
      home: all.bots.chats.home,
      ...extension,
      errorSize: catalog.errorSize.replace('{{limit}}', String(limits.fileBytes / 1000000)),
      errorTotal: catalog.errorTotal.replace('{{limit}}', String(limits.batchBytes / 1000000))
    }
  }
  return labels
}
