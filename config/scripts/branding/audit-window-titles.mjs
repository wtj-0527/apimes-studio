import ts from 'typescript-api'

export function auditWindowTitles(file, node, emit, key) {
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
    if (/^(?:BrowserWindow|openAppWindow|createMainWindow)$/.test(name)) {
      for (const options of args) {
        if (!ts.isObjectLiteralExpression(options)) {
          continue
        }
        for (const prop of options.properties) {
          if (prop.name && key(prop.name) === 'title') {
            checkWindowTitle(prop)
          }
        }
      }
    }
    if (name === 'setProgress') {
      emit(args[0])
    }
  }
}
