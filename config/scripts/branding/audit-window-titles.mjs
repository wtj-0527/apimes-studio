import ts from 'typescript-api'

// show: false is also used for windows revealed after loading.
const permanentlyHidden = new Set([
  'src/main/browser/hidden-helper-window.ts',
  'src/main/browser/backends/offscreen-page-window-lifecycle.ts',
  'src/main/lib/html-to-pdf.ts'
])

export function auditWindowTitles(file, node, emit, key, report) {
  // Native window titles can be computed long before setTitle receives an opaque parameter.
  function checkWindowTitle(value) {
    if (
      ts.isCallExpression(value) &&
      /^(?:translateMain|applyApimesBrand)$/.test(value.expression.getText())
    ) {
      return
    }
    if (
      ts.isStringLiteralLike(value) ||
      ts.isIdentifier(value) ||
      ts.isTemplateExpression(value) ||
      (ts.isBinaryExpression(value) && value.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      emit(value)
      return
    }
    ts.forEachChild(value, checkWindowTitle)
  }
  if (
    ts.isVariableDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  ) {
    const name = node.name?.getText() ?? ''
    if (
      /(?:Window(?:Base)?Title|BaseTitles?|_WINDOW_TITLE)$/.test(name) ||
      (file.startsWith('src/main/window/') && name.endsWith('Title'))
    ) {
      checkWindowTitle(node)
    }
  }
  if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
    const name = node.expression.getText().split('.').pop()
    const args = node.arguments ?? []
    if (/^(?:BrowserWindow|BaseWindow|openAppWindow|createMainWindow)$/.test(name)) {
      const options = args[0]
      if (options && !ts.isObjectLiteralExpression(options)) {
        return
      }
      const properties = options?.properties ?? []
      const title = properties.find((prop) => prop.name && key(prop.name) === 'title')
      if (title) {
        checkWindowTitle(title)
      } else if (
        ts.isNewExpression(node) &&
        (name === 'BrowserWindow' || name === 'BaseWindow') &&
        !file.endsWith('-electron-fixture.ts')
      ) {
        const hidden = properties.some(
          (prop) =>
            ts.isPropertyAssignment(prop) &&
            key(prop.name) === 'show' &&
            prop.initializer.kind === ts.SyntaxKind.FalseKeyword
        )
        if (!hidden || !permanentlyHidden.has(file)) {
          report(`${name} missing explicit title`)
        }
      }
    }
    if (name === 'setProgress') {
      emit(args[0])
    }
  }
}
