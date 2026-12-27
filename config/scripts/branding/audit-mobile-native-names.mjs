// No PR check compiles the phone's native code, so a name an upstream sync leaves behind only fails the release build.
const nativeSource =
  /^mobile\/(?:.*\.(?:swift|kts?|java|mm?|h|podspec|gradle|properties|xml|plist|entitlements)|.*\/expo-module\.config\.json|modules\/.*\.(?:tsx?|json))$/

// Case-sensitive on purpose: NSURLErrorCancelled contains "orCa".
const upstreamName = /[\w.-]*(?:orca|Orca|ORCA)[\w.-]*/g

// TODO: delete this exception when the module is renamed. It keeps its upstream name while 0.0.6 is in acceptance.
const unrenamedModule = 'mobile/modules/orca-crash-capture/'

const shell = 'mobile/modules/apimes-mobile-web-shell'
const permitted = new Map([
  // Shared with the page: mobile/src/mobile-web-shell/bridge/page-geometry/bridge-chat-dismiss-zone.ts.
  [
    `${shell}/ios/MobileWebShellInteractiveKeyboardDismiss.swift`,
    [
      '__orcaInteractiveKeyboardDragSettled',
      '__orcaInteractiveKeyboardDragEnd',
      '__orcaInteractiveKeyboardDrag',
      '--orca-live-kb-transition-duration',
      '--orca-live-kb-inset'
    ]
  ],
  [
    `${shell}/android/src/main/java/expo/modules/apimesmobilewebshell/MobileWebShellDocumentViewerPolicy.kt`,
    [
      "Document URI is outside Orca's FileProvider",
      "Document path is outside Orca's cache folder",
      "Document file escapes Orca's cache folder"
    ]
  ],
  [`${shell}/tests/MobileWebShellChecks.swift`, ['"orca-doc-policy-']],
  // Installed phones already store dismissals under this key.
  [
    'mobile/modules/apimes-notification-dismissal/ios/PushDismissalLedger.swift',
    ['"orca.pushDismissals.v1"']
  ],
  [
    'mobile/modules/apimes-notification-dismissal/tests/PushDismissalLedgerChecks.swift',
    ['"orca.qa.dismissal."']
  ],
  // Upstream attribution.
  [
    'mobile/packages/expo-two-way-audio/ios/ExpoTwoWayAudio.podspec',
    ["'https://github.com/stablyai/orca.git'"]
  ]
])

export function mobileNativeNameFindings(file, source) {
  if (!nativeSource.test(file) || file.startsWith(unrenamedModule)) {
    return []
  }
  const found = [...file.matchAll(upstreamName)].map(([name]) => [1, `file path: ${name}`])
  for (const [index, line] of source.split('\n').entries()) {
    if (/^\s*(?:\/\/|\/?\*|<!--|# )/.test(line)) {
      continue
    }
    const code = (permitted.get(file) ?? []).reduce((rest, text) => rest.replaceAll(text, ''), line)
    for (const [name] of code.matchAll(upstreamName)) {
      found.push([index + 1, name])
    }
  }
  return found
}
