import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import { probeAvatarGenerationCapability } from './avatar-generation-capability'

const installed = new Set<string>()
const spawned: string[] = []
let loginStatusCode = 0

vi.mock('../text-generation/execution/source-control-agent-launch', () => ({
  findSourceControlAgentBinary: async (input: { binary: string }) =>
    installed.has(input.binary) ? `/bin/${input.binary}` : null,
  spawnSourceControlAgent: (input: { binary: string; args: string[] }) => {
    spawned.push(input.binary)
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter() })
    queueMicrotask(() => {
      if (input.args[0] === 'features') {
        child.stdout.emit('data', Buffer.from('image_generation  stable  true\n'))
      }
      child.emit('close', input.args[0] === 'login' ? loginStatusCode : 0)
    })
    return child
  }
}))

describe('probeAvatarGenerationCapability', () => {
  it('spawns only found agents, by absolute path', async () => {
    installed.clear()
    installed.add('codex')
    spawned.length = 0

    const capability = await probeAvatarGenerationCapability(async () => ({}))

    expect(capability.agents).toEqual([{ agent: 'codex', status: 'ready' }])
    expect(spawned).toEqual(['/bin/codex', '/bin/codex'])
  })

  it('counts Codex routed to APIMes as signed in without a Codex login', async () => {
    installed.clear()
    installed.add('codex')
    loginStatusCode = 1
    const status = async (routed: boolean) =>
      (await probeAvatarGenerationCapability(async () => ({}), routed)).agents

    expect(await status(false)).toEqual([{ agent: 'codex', status: 'signed-out' }])
    expect(await status(true)).toEqual([{ agent: 'codex', status: 'ready' }])
  })
})
