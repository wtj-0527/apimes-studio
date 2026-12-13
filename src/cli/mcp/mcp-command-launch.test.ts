import { describe, expect, it } from 'vitest'
import { prepareMcpCommandLaunch } from './mcp-command-launch'

describe('prepareMcpCommandLaunch APIMES_STUDIO_USER_DATA_PATH boundary', () => {
  it('preserves APIMES_STUDIO_USER_DATA_PATH only for opted-in structured-session launches', () => {
    const server = { command: process.execPath, args: ['server.js'], env: {} }
    const sealedBase = {
      APIMES_STUDIO_STRUCTURED_SESSION: '1',
      APIMES_STUDIO_AGENT_SESSION_ID: 'chat-1',
      APIMES_STUDIO_USER_DATA_PATH: '/custom/orca-profile',
      ELECTRON_RUN_AS_NODE: '1',
      APIMES_STUDIO_MCP_STDIO_TARGET: '{"command":"node"}'
    }

    const bridged = prepareMcpCommandLaunch(server, process.cwd(), {
      platform: 'linux',
      baseEnv: sealedBase,
      preserveUserDataPath: true
    })
    expect(bridged.env.APIMES_STUDIO_USER_DATA_PATH).toBe('/custom/orca-profile')
    expect(bridged.env.APIMES_STUDIO_AGENT_SESSION_ID).toBe('chat-1')
    expect(bridged.env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(bridged.env.APIMES_STUDIO_MCP_STDIO_TARGET).toBeUndefined()

    // Default callers (orca mcp connect / exec) and non-structured shells still strip it.
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), { platform: 'linux', baseEnv: sealedBase }).env
        .APIMES_STUDIO_USER_DATA_PATH
    ).toBeUndefined()
    expect(
      prepareMcpCommandLaunch(server, process.cwd(), {
        platform: 'linux',
        baseEnv: {
          APIMES_STUDIO_USER_DATA_PATH: '/custom/orca-profile',
          APIMES_STUDIO_STRUCTURED_SESSION: ''
        },
        preserveUserDataPath: true
      }).env.APIMES_STUDIO_USER_DATA_PATH
    ).toBeUndefined()
  })

  it('matches structured marker and APIMES_STUDIO_USER_DATA_PATH case-insensitively on Windows', () => {
    const server = { command: 'C:\\node\\node.exe', args: ['server.js'], env: {} }
    const winBase = {
      apimes_studio_structured_session: '1',
      apimes_studio_user_data_path: 'C:\\Users\\alice\\AppData\\Roaming\\orca-dev',
      apimes_studio_mcp_stdio_target_0: 'chunk'
    }

    const kept = prepareMcpCommandLaunch(server, 'C:\\work', {
      platform: 'win32',
      baseEnv: winBase,
      preserveUserDataPath: true
    })
    expect(kept.env.apimes_studio_user_data_path).toBe(
      'C:\\Users\\alice\\AppData\\Roaming\\orca-dev'
    )
    expect(kept.env.apimes_studio_mcp_stdio_target_0).toBeUndefined()

    const overridden = prepareMcpCommandLaunch(
      { ...server, env: { APIMES_STUDIO_USER_DATA_PATH: 'C:\\explicit\\profile' } },
      'C:\\work',
      { platform: 'win32', baseEnv: winBase, preserveUserDataPath: true }
    )
    expect(overridden.env.APIMES_STUDIO_USER_DATA_PATH).toBe('C:\\explicit\\profile')
    expect(overridden.env.apimes_studio_user_data_path).toBeUndefined()
  })
})
