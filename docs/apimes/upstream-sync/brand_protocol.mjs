import ts from 'typescript-api'

const name = String.fromCharCode(111, 114, 99, 97)
const sshOwners = new Map([
  ['src/main/ssh/runtime-access/runtime-ssh-access.ts', 'sshAccessBlockerMessage'],
  [`src/main/ssh/targets/ssh-target-${name}d-claims.ts`, `${name}dTargetBlockerMessage`]
])
const sshCodes = new Set(
  [
    'target_not_found',
    'target_owned',
    'owner_unrecorded',
    'direct_ssh_repositories',
    'direct_ssh_folder_workspaces',
    'direct_ssh_terminal_leases',
    'saved_port_forwards',
    'dependent_state',
    'dependency_unverifiable'
  ].map((suffix) => `${name}d_migration_${suffix}`)
)

export function legacyRelayCommand(token, file, line) {
  if (
    file.fileName !== 'src/main/ssh/legacy-relay/cli/legacy-relay-cli-server.ts' ||
    !ts.isStringLiteral(token) ||
    token.text !== name
  ) {
    return false
  }
  const property = token.parent
  if (
    !ts.isPropertyAssignment(property) ||
    property.name.getText(file) !== 'compatibilityCliCommand' ||
    property.initializer !== token
  ) {
    return false
  }
  const params = property.parent.parent
  if (!ts.isPropertyAssignment(params) || params.name.getText(file) !== 'params') {
    return false
  }
  const statement = params.parent.parent
  if (!ts.isReturnStatement(statement) || !ts.isCaseClause(statement.parent)) {
    return false
  }
  const clause = statement.parent
  const owner = ts.findAncestor(clause, ts.isFunctionLike)
  if (
    !owner ||
    !ts.isFunctionDeclaration(owner) ||
    owner.name?.text !== 'buildCall' ||
    clause.parent.parent.expression.getText(file) !== 'command'
  ) {
    return false
  }
  const row = file.text.slice(file.getLineStarts()[line - 1], file.getLineStarts()[line]).trim()
  return ['check', 'ask'].some(
    (action) =>
      clause.expression.getText(file) === `'orchestration ${action}'` &&
      params.parent.properties[0].getText(file) === `method: 'orchestration.${action}'` &&
      row === `compatibilityCliCommand: '${name}'${action === 'check' ? ',' : ''}`
  )
}

export function migrationLiteral(token, file, line) {
  if (!ts.isStringLiteral(token)) {
    return false
  }
  const text = file.text.slice(file.getLineStarts()[line - 1], file.getLineStarts()[line]).trim()
  const owner = ts.findAncestor(token, ts.isFunctionLike)
  if (!owner || !ts.isFunctionDeclaration(owner)) {
    return false
  }
  const parent = token.parent
  if (ts.isCaseClause(parent) && parent.expression === token) {
    return (
      sshOwners.has(file.fileName) &&
      sshOwners.get(file.fileName) === owner.name?.text &&
      parent.parent.parent.expression.getText(file) === 'blocker.code' &&
      sshCodes.has(token.text) &&
      text === `case '${token.text}':`
    )
  }
  if (file.fileName === 'src/main/ssh/host-server/ssh-host-server-on-connect.ts') {
    return (
      owner.name?.text === 'afterConversion' &&
      ts.isBinaryExpression(parent) &&
      text === `if (result.code === '${name}d_migration_terminals') {`
    )
  }
  if (
    file.fileName !== `src/shared/${name}d-migration/${name}d-migration-terminal-restore-hints.ts`
  ) {
    return false
  }
  const prefix = `${name}d_migration_terminal_restore_hints_`
  return (
    owner.name?.text ===
      `parse${name[0].toUpperCase() + name.slice(1)}dMigrationTerminalRestoreHintsText` &&
    ts.isNewExpression(parent) &&
    ts.isThrowStatement(parent.parent) &&
    [`${prefix}too_large`, `${prefix}not_json`].includes(token.text) &&
    text === `throw new Error('${token.text}')`
  )
}
