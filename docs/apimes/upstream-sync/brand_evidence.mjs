import { visit } from 'jsonc-parser'
export function upstreamEvidence(source, name) {
  const lines = source.split(/\r?\n/)
  const evidence = {}
  const url = new RegExp(
    `^https://github\\.com/stablyai/${name}/(?:issues/[1-9]\\d*(?:#issuecomment-\\d+)?|pull/[1-9]\\d*|actions/runs/[1-9]\\d*)$`
  )
  let invalid = false
  visit(
    source,
    {
      onError() {
        invalid = true
      },
      onLiteralValue(value, offset, length, line, column, getPath) {
        const path = getPath()
        if (
          path.length !== 4 ||
          path[0] !== 'gates' ||
          !Number.isInteger(path[1]) ||
          path[2] !== 'motivatingLinks' ||
          !Number.isInteger(path[3]) ||
          !url.test(value)
        ) {
          return
        }
        const text = lines[line]?.trim().replace(/,$/, '')
        if (
          text === JSON.stringify(value) ||
          text === `"motivatingLinks": [${JSON.stringify(value)}]`
        ) {
          evidence[line + 1] = 'upstream-evidence'
        }
      }
    },
    { allowTrailingComma: true }
  )
  return invalid ? {} : evidence
}
