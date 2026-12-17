import ts from 'typescript-api'
// Resolve only literal fragments. Never evaluate repository code or interpolate user data.
export function assembledLines(file, name) {
  const lines = new Set()
  const inherited = new Set()
  const bindings = new Map()
  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      node.parent.flags & ts.NodeFlags.Const
    ) {
      bindings.set(node.name.text, bindings.has(node.name.text) ? null : node.initializer)
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  function value(node, depth = 0) {
    if (!node || depth > 8) {
      return '\0'
    }
    const child = (n) => value(n, depth + 1)
    if (ts.isStringLiteralLike(node)) {
      return node.text
    }
    if (ts.isIdentifier(node)) {
      return child(bindings.get(node.text))
    }
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)
    ) {
      return child(node.expression)
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'concat' &&
      ts.isStringLiteralLike(node.expression.expression)
    ) {
      return child(node.expression.expression) + node.arguments.map(child).join('')
    }
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      return child(node.left) + child(node.right)
    }
    if (ts.isTemplateExpression(node)) {
      return (
        node.head.text +
        node.templateSpans.map((span) => child(span.expression) + span.literal.text).join('')
      )
    }
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'join' &&
      ts.isArrayLiteralExpression(node.expression.expression) &&
      child(node.arguments[0]) === ''
    ) {
      return node.expression.expression.elements.map(child).join('')
    }
    return '\0'
  }
  function check(node) {
    if (
      ts.isBinaryExpression(node) ||
      ts.isTemplateExpression(node) ||
      ts.isCallExpression(node) ||
      ts.isStringLiteralLike(node)
    ) {
      const rendered = value(node).toLowerCase()
      if (!rendered.includes(name)) {
        return ts.forEachChild(node, check)
      }
      // An unrelated identifier or comment containing the token must not mask a split value.
      let explicit = 0
      function countLiteral(part) {
        if (ts.isStringLiteralLike(part) || ts.isTemplateLiteralToken(part)) {
          explicit += part.getText(file).toLowerCase().split(name).length - 1
        } else {
          ts.forEachChild(part, countLiteral)
        }
      }
      countLiteral(node)
      if (rendered.split(name).length - 1 > explicit) {
        const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1
        const fragments = ts.isTemplateExpression(node)
          ? node.templateSpans.map((span) => span.expression)
          : ts.isBinaryExpression(node)
            ? [node.left, node.right]
            : ts.isCallExpression(node) &&
                ts.isPropertyAccessExpression(node.expression) &&
                ts.isArrayLiteralExpression(node.expression.expression)
              ? node.expression.expression.elements
              : []
        if (fragments.some((fragment) => value(fragment).toLowerCase().includes(name))) {
          inherited.add(line)
        } else {
          lines.add(line)
        }
      }
    }
    ts.forEachChild(node, check)
  }
  check(file)
  return { assembled: [...lines], inherited: [...inherited].filter((line) => !lines.has(line)) }
}
