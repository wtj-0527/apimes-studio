// Large upstream merges exceed the platform command-line limit.
export function scanFileBatches(files, scan) {
  const results = []
  const limit = process.platform === 'win32' ? 24000 : 160000
  let batch = []
  let size = 0
  for (const file of files) {
    const bytes = Buffer.byteLength(file) + 10
    if (batch.length && size + bytes > limit) {
      results.push(...scan(batch))
      batch = []
      size = 0
    }
    batch.push(file)
    size += bytes
  }
  if (batch.length) {
    results.push(...scan(batch))
  }
  return results
}
