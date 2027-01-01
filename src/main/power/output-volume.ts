import { runProcess } from '@orca/process-host'
import type { OutputVolume, VolumeChange } from '../../shared/diagnostics/output-volume'

async function command(file: string, args: string[]) {
  const { stdout, code, timedOut } = await runProcess({
    program: file,
    args,
    timeoutMs: 2000,
    maxOutputBytes: 8192,
    env: { ...process.env, LC_ALL: 'C' }
  })
  if (timedOut || code !== 0) {
    throw new Error('Audio device unavailable')
  }
  return stdout.trim()
}
const script = `on run argv
if (output volume of (get volume settings)) is missing value then return "missing value"
if item 1 of argv is not "-" then set volume output volume ((item 1 of argv) as integer)
if item 2 of argv is "true" then set volume with output muted
if item 2 of argv is "false" then set volume without output muted
set currentSettings to get volume settings
return {output volume of currentSettings, output muted of currentSettings}
end run`

export function parseOutputVolume(tool: 'mac' | 'wpctl' | 'pactl', text: string): OutputVolume {
  if (tool === 'mac' && text.includes('missing value')) {
    return 'unsupported'
  }
  const match =
    tool === 'mac'
      ? /^(\d+), (true|false)$/.exec(text)
      : tool === 'wpctl'
        ? /^Volume:\s*([\d.]+)(?:\s+(\[MUTED\]))?$/.exec(text)
        : /(\d+)%[\s\S]*Mute:\s*(yes|no)$/.exec(text)
  if (!match || !Number.isFinite(Number(match[1]))) {
    return 'absent'
  }
  return {
    level: Math.min(100, Math.round(Number(match[1]) * (tool === 'wpctl' ? 100 : 1))),
    muted: ['true', '[MUTED]', 'yes'].includes(match[2])
  }
}

async function linuxVolume({ level, muted }: VolumeChange): Promise<OutputVolume> {
  const sink = '@DEFAULT_AUDIO_SINK@'
  try {
    if (level !== undefined) {
      await command('wpctl', ['set-volume', sink, `${level}%`])
    }
    if (muted !== undefined) {
      await command('wpctl', ['set-mute', sink, muted ? '1' : '0'])
    }
    return parseOutputVolume('wpctl', await command('wpctl', ['get-volume', sink]))
  } catch (error) {
    const missing = (error instanceof Error && 'code' in error && error.code) === 'ENOENT'
    const target = '@DEFAULT_SINK@'
    try {
      if (level !== undefined) {
        await command('pactl', ['set-sink-volume', target, `${level}%`])
      }
      if (muted !== undefined) {
        await command('pactl', ['set-sink-mute', target, muted ? '1' : '0'])
      }
      const [volume, mute] = await Promise.all(
        ['get-sink-volume', 'get-sink-mute'].map((op) => command('pactl', [op, target]))
      )
      return parseOutputVolume('pactl', `${volume}\n${mute}`)
    } catch (fallback) {
      return missing &&
        (fallback instanceof Error && 'code' in fallback && fallback.code) === 'ENOENT'
        ? 'hidden'
        : 'absent'
    }
  }
}

export async function outputVolume(change: VolumeChange): Promise<OutputVolume> {
  if (process.platform === 'linux') {
    return linuxVolume(change)
  }
  if (process.platform === 'win32') {
    const { windowsOutputVolume } = await import('./windows-power-request')
    return windowsOutputVolume(change.level, change.muted) ?? 'absent'
  }
  if (process.platform !== 'darwin') {
    return 'hidden'
  }
  const result = await command('/usr/bin/osascript', [
    '-e',
    script,
    String(change.level ?? '-'),
    String(change.muted ?? '-')
  ])
  return parseOutputVolume('mac', result)
}
