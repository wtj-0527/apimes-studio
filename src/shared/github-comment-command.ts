/** The connector supplies the slash command only when the server supports it. */
export function githubCommentCommand(
  prefix: string | undefined,
  folder: string
): string | undefined {
  return prefix && /^\/[a-z0-9-]+$/.test(prefix) ? `${prefix} ${folder}` : undefined
}
