import ts from 'typescript-api'
// Calls that write their mail in the app's name (appMailInOwnName) before it is stored or relayed.
const BRANDED_MAIL_SINKS = /^(appMailInOwnName|escalateWorkerFailure|relayWorkerMail|sendNotice)$/

export function inAppMail(node) {
  for (let at = node.parent; at; at = at.parent) {
    if (
      ts.isCallExpression(at) &&
      BRANDED_MAIL_SINKS.test(at.expression.getText().split('.').pop())
    ) {
      return true
    }
  }
  return false
}

export function stale(text, identity = false) {
  if (identity && /orca/i.test(text)) {
    return true
  }
  return /(?<![\w./-])orcas?(?![\w/-]|\.d\.ts\b)|@orca-(?:bots|ide)\b|github\.com\/stablyai\/orca\/issues(?!\/\d)|\borca\.dev\b|@stably\.ai\b|\borca-(?:plugin|catalog)\.json\b/i.test(
    // `orca.chat` is the plugin SDK's own object name, which plugin authors type.
    text.replace('export default function activate(orca)', '').replace(/\borca\.chat\b/g, '')
  )
}

/** An example address, folder or repository named after Orca (`https://github.com/acme/orca-notes`,
 *  `~/orca`) in shown text, else ''. stale() lets names inside a path through, since most are real
 *  files. Dot folders, the plugin SDK's `types/orca` and links to one upstream issue are real too. */
export function upstreamExample(text) {
  return (
    /[\\/](?!\.)[\w.-]*(?<![a-z0-9])orca(?![a-z0-9])[\w.-]*/i.exec(
      text
        .replaceAll('/types/orca/', '/types/')
        .replace(/github\.com\/stablyai\/orca\/(?:issues|pull)\/\d+/g, '')
    )?.[0] ?? ''
  )
}

// Approved references to the compatible upstream plugin ecosystem, never Studio's own name.
export const pluginCompatibilityLabels = new Set([
  'Compatible with Orca plugins. Most work right after installing.',
  'Orca compatible',
  '兼容 Orca 插件，多数可直接安装使用。',
  '兼容 Orca 插件',
  '相容 Orca 外掛，多數可直接安裝使用。',
  '相容 Orca 外掛',
  'Orca 플러그인과 호환됩니다. 대부분 설치 후 바로 사용할 수 있습니다.',
  'Orca 호환',
  'Orca プラグインに対応しています。ほとんどはインストール後すぐに使えます。',
  'Orca 互換',
  'Compatible con los complementos de Orca. La mayoría funciona nada más instalarse.',
  'Compatible con Orca',
  'Compatible avec les extensions Orca. La plupart fonctionnent dès l’installation.',
  'Compatible avec Orca',
  'Compatível com plugins do Orca. A maioria funciona logo após a instalação.',
  'Compatível com o Orca',
  'Поддерживаются плагины Orca. Большинство работает сразу после установки.',
  'Совместимо с Orca',
  'Orca eklentileriyle uyumludur. Çoğu kurulumdan hemen sonra çalışır.',
  'Orca uyumlu',
  'Kompatibel mit Orca-Plugins. Die meisten funktionieren direkt nach der Installation.',
  'Orca-kompatibel'
])

export function unapprovedPluginCopy(file, value) {
  return (
    file === 'src/renderer/src/components/plugins/presentation/apimes-plugin-compatibility.ts' &&
    /\borca\b/i.test(value) &&
    !pluginCompatibilityLabels.has(value)
  )
}
