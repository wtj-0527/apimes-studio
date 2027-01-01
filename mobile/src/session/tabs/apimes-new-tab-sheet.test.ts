import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const SOURCE = join(import.meta.dirname, '../..')

describe('the phone’s New tab sheet', () => {
  // A reset drops the bot's conversation, and /clear already does it; an upstream sync brings the entry back.
  it('has no way to start a Home chat over', () => {
    const callers = readdirSync(SOURCE, { recursive: true, encoding: 'utf8' })
      .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
      .filter((path) =>
        /bots\.chat\.reset|bots\.newHomeChat/.test(readFileSync(join(SOURCE, path), 'utf8'))
      )
    expect(callers).toEqual([])
  })
})
