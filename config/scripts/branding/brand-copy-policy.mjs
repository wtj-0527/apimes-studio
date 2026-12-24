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
  return /(?<![\w./-])orca(?![\w/-]|\.d\.ts\b)|@orca-(?:bots|ide)\b|github\.com\/stablyai\/orca\/issues(?!\/\d)|\borca\.dev\b|\borca-(?:plugin|catalog)\.json\b/i.test(
    text.replace('export default function activate(orca)', '')
  )
}

// Approved references to the compatible upstream plugin ecosystem, never Studio's own name.
export const pluginCompatibilityLabels = new Set([
  'Compatible with Orca plugins. Install and use them directly.',
  'Orca compatible',
  '兼容 Orca 插件，可直接安装使用。',
  '兼容 Orca 插件',
  '相容 Orca 外掛，可直接安裝使用。',
  '相容 Orca 外掛',
  'Orca 플러그인과 호환됩니다. 바로 설치하여 사용할 수 있습니다.',
  'Orca 호환',
  'Orca プラグインに対応しています。インストールしてすぐに使えます。',
  'Orca 互換',
  'Compatible con los complementos de Orca. Instálalos y úsalos directamente.',
  'Compatible con Orca',
  'Compatible avec les extensions Orca. Installez-les et utilisez-les directement.',
  'Compatible avec Orca',
  'Compatível com plugins do Orca. Instale e use diretamente.',
  'Compatível com o Orca',
  'Поддерживаются плагины Orca. Их можно установить и сразу использовать.',
  'Совместимо с Orca',
  'Orca eklentileriyle uyumludur. Hemen kurup kullanabilirsiniz.',
  'Orca uyumlu',
  'Kompatibel mit Orca-Plugins. Direkt installieren und verwenden.',
  'Orca-kompatibel'
])

export function unapprovedPluginCopy(file, value) {
  return (
    file === 'src/renderer/src/components/plugins/presentation/apimes-plugin-compatibility.ts' &&
    /\borca\b/i.test(value) &&
    !pluginCompatibilityLabels.has(value)
  )
}
