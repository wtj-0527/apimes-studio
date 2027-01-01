import ts from 'typescript-api'

/** Whether `node` only runs where apimesShowsUpstreamCommunity() says so. */
export function communityGuarded(node) {
  const gate = 'apimesShowsUpstreamCommunity()'
  const and = (expr) =>
    ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  const gated = (expr) =>
    and(expr) ? gated(expr.left) || gated(expr.right) : expr.getText() === gate
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent
    if (
      ts.isConditionalExpression(parent) &&
      parent.whenTrue === child &&
      gated(parent.condition)
    ) {
      return true
    }
    if (and(parent) && parent.right === child && gated(parent.left)) {
      return true
    }
    if (
      ts.isBlock(parent) &&
      parent.statements.some(
        (statement) =>
          statement.end <= child.pos &&
          ts.isIfStatement(statement) &&
          statement.expression.getText() === `!${gate}` &&
          ts.isBlock(statement.thenStatement) &&
          statement.thenStatement.statements[0]?.kind === ts.SyntaxKind.ReturnStatement
      )
    ) {
      return true
    }
  }
  return false
}
