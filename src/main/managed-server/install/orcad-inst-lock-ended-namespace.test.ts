// Run the guard's orcad.lock liveness check in /bin/sh against a fake /proc (WSL terminate keeps the boot id).
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { posixSlotLaunchGuardCommands } from './orcad-remote-pid-marker'
import { getRemoteHostPlatform } from '../../ssh/remote-host/ssh-remote-platform'

const describeOnPosix = process.platform === 'win32' ? describe.skip : describe
const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) {
    chmodRecursivelyReadable(root)
    rmSync(root, { recursive: true, force: true })
  }
})

function chmodRecursivelyReadable(root: string): void {
  spawnSync('chmod', ['-R', 'u+rwx', root])
}

type FakeProcess = {
  /** PID-namespace link target's bracketed inode, e.g. `[222]`. */
  ns: string
  comm?: string
  argv0?: string
  /** NSpid values; more than one means nested below the /proc mount's namespace. */
  nspid?: string
  /** Its namespace link cannot be read (ptrace denied). */
  unreadable?: boolean
  /** Its status cannot be read either. */
  statusUnreadable?: boolean
}

type Scenario = {
  /** This shell's PID namespace; '' when it can't be read. Default [222]. */
  pns?: string
  wsl: boolean
  processes: Record<string, FakeProcess>
  /** This shell's own NSpid line. */
  selfNspid?: string
  lock: Record<string, unknown>
  bootId?: string
  /** This pid's /proc entry disappears just before the namespace listing (it exited). */
  vanishes?: string
  /** `stat -c %d /` answers this instead of the lock's own device. */
  rootDevice?: string
  /** The data-root probe's answer, and the runtime record it read the socket from. */
  probe?: string
  metadata?: Record<string, unknown>
  /** Exit status of the slot's own `--reclaim-stale-lock --yes`; it answers 0 only once it took the lock. */
  slotReclaim?: number
  /** A Node slot whose bundle predates the reclaim command, instead of a standalone server. */
  oldBundle?: boolean
}

// Why shims: the fake /proc cannot change mid-check, and BSD stat spells `-c %d` as `-f %d`.
const SHELL_SHIMS =
  'ls() { [ -n "$VANISH" ] && rm -rf "$VANISH"; command ls "$@"; }; ' +
  'stat() { [ "$2" = %d ] || { command stat "$@"; return; }; apimes_studio_t=$3; ' +
  'if [ -n "$OFF_ROOT_FILE" ] && [ "$apimes_studio_t" = "$OFF_ROOT_FILE" ]; then echo 999999; return 0; fi; ' +
  'if [ "$apimes_studio_t" = / ]; then [ -n "$FAKE_ROOT_DEV" ] && { echo "$FAKE_ROOT_DEV"; return 0; }; apimes_studio_t=$FAKE_ROOT; fi; ' +
  'if command stat -c %d / >/dev/null 2>&1; then command stat -c %d "$apimes_studio_t"; else command stat -f %d "$apimes_studio_t"; fi; }; '

const SHELLS = ['/bin/sh', '/bin/zsh'].filter((shell) => existsSync(shell))

const WSL_INIT = { ns: '[222]', comm: 'SessionLeader', argv0: '/init', nspid: '9' }

type MutexOwner = {
  boot: string
  machine: string
  /** The owner file sits on another device than / (orcad.lock stays on /'s). */
  offRoot?: boolean
}

/** Exit status of `apimes_studio_inst_lock_dead`: 0 dead, 1 not provably dead. */
function lockDead(scenario: Scenario, shell = '/bin/sh', owner?: MutexOwner): number {
  const root = mkdtempSync(join(tmpdir(), 'orcad-ns-'))
  roots.push(root)
  const proc = join(root, 'proc')
  mkdirSync(join(proc, 'sys/kernel/random'), { recursive: true })
  writeFileSync(join(proc, 'sys/kernel/random/boot_id'), `${scenario.bootId ?? 'boot-a'}\n`)
  if (scenario.wsl) {
    mkdirSync(join(proc, 'sys/fs/binfmt_misc'), { recursive: true })
    writeFileSync(join(proc, 'sys/fs/binfmt_misc/WSLInterop'), 'enabled\n')
  }
  mkdirSync(join(proc, 'self'))
  writeFileSync(join(proc, 'self/status'), `Name:\tsh\nNSpid:\t${scenario.selfNspid ?? '700'}\n`)
  for (const [pid, fake] of Object.entries(scenario.processes)) {
    mkdirSync(join(proc, pid, 'ns'), { recursive: true })
    symlinkSync(`pid:${fake.ns}`, join(proc, pid, 'ns/pid'))
    writeFileSync(join(proc, pid, 'comm'), `${fake.comm ?? 'node'}\n`)
    writeFileSync(join(proc, pid, 'cmdline'), `${fake.argv0 ?? 'node'}\0arg\0`)
    writeFileSync(join(proc, pid, 'status'), `Name:\tx\nNSpid:\t${fake.nspid ?? pid}\n`)
    if (fake.unreadable) {
      chmodSync(join(proc, pid, 'ns'), 0o000)
    }
    if (fake.statusUnreadable) {
      chmodSync(join(proc, pid, 'status'), 0o000)
    }
  }
  const lockPath = join(root, 'orcad.lock')
  writeFileSync(lockPath, JSON.stringify({ pid: 4242, ...scenario.lock }))
  const metadataPath = join(root, 'apimes-studio-runtime.json')
  if (scenario.metadata) {
    writeFileSync(metadataPath, JSON.stringify(scenario.metadata, null, 2))
  }
  const slotServer = join(root, scenario.oldBundle ? 'apimes-studiod-server.js' : 'orcad')
  writeFileSync(
    slotServer,
    `#!/bin/sh\necho "$@" >> ${JSON.stringify(join(root, 'asked'))}\nexit ${scenario.slotReclaim ?? 1}\n`,
    { mode: scenario.oldBundle ? 0o600 : 0o700 }
  )
  // The launch-mutex owner file, apart from orcad.lock so its own device is the one judged.
  const ownerPath = join(root, 'owner.tag.4242')
  writeFileSync(ownerPath, '')
  const commands = posixSlotLaunchGuardCommands({
    host: getRemoteHostPlatform('linux-x64'),
    lockPath: join(root, 'launch.lock'),
    pidFile: join(root, 'pid'),
    readinessFile: join(root, 'ready'),
    slotBootTag: 'tag',
    crossNsProbe: 'echo UNKNOWN',
    launcher: '',
    server: '',
    standalone: ''
  })
  const pick = (marker: string): string => {
    const found = commands.find((command) => command.includes(marker))
    expect(found).toBeDefined()
    return found!
  }
  // Only function definitions: the guard's own steps would take locks and launch.
  const definitions = [
    pick('apimes_studio_jstr() {'),
    pick('apimes_studio_pns_ended() {'),
    pick('apimes_studio_lk_reclaimed() {'),
    pick('apimes_studio_inst_lock_dead() {'),
    pick('apimes_studio_pid_state() {')
  ]
    .join(' ')
    .replaceAll('/proc/', `${proc}/`)
  // The launch-mutex judge reads the owner file's boot line and machine id instead of the lock JSON.
  const judge = owner
    ? `apimes_studio_lboot='linux:boot-a:900/[222]'; apimes_studio_path_is_local() { return 0; }; ` +
      `apimes_studio_owner_ns_ended ${JSON.stringify(ownerPath)} '${owner.boot}' '${owner.machine}'`
    : 'apimes_studio_inst_lock_dead'
  const script =
    `apimes_studio_inst_lock=${JSON.stringify(lockPath)}; apimes_studio_lmid=machine-a; apimes_studio_bt=; apimes_studio_lnode=$(uname -n); ` +
    `apimes_studio_ud=${JSON.stringify(root)}; apimes_studio_standalone=${JSON.stringify(join(root, 'orcad'))}; ` +
    `apimes_studio_server=${JSON.stringify(join(root, 'apimes-studiod-server.js'))}; apimes_studio_launcher=$apimes_studio_server; ` +
    `apimes_studio_pick_rt() { apimes_studio_runtime=/bin/sh; }; ` +
    `apimes_studio_meta_file=${JSON.stringify(metadataPath)}; apimes_studio_ns_probe=${scenario.probe ?? 'UNKNOWN'}; ` +
    `apimes_studio_pns='${scenario.pns ?? '[222]'}'; ${SHELL_SHIMS}${definitions} ${judge}`
  const env = {
    PATH: process.env.PATH,
    ...(owner?.offRoot ? { OFF_ROOT_FILE: ownerPath } : {}),
    FAKE_ROOT: root,
    ...(scenario.vanishes ? { VANISH: join(proc, scenario.vanishes) } : {}),
    ...(scenario.rootDevice ? { FAKE_ROOT_DEV: scenario.rootDevice } : {})
  }
  return spawnSync(shell, ['-c', script], { env }).status ?? -1
}

describeOnPosix.each(SHELLS)(
  'orcad.lock from another PID namespace on the same boot (%s)',
  (shell) => {
    const restartedDistro: Scenario = {
      wsl: true,
      processes: { '9': WSL_INIT, '57': { ns: '[222]' } },
      lock: { bootId: 'boot-a', linuxPidNs: '[111]', machineIdentity: 'machine-a' }
    }

    it('is dead on a WSL guest, judged from the top-level namespace, when no process is in it', () => {
      expect(lockDead(restartedDistro, shell)).toBe(0)
    })

    it('stays live while a process here (a child namespace) is in its namespace', () => {
      expect(
        lockDead(
          { ...restartedDistro, processes: { '9': WSL_INIT, '900': { ns: '[111]' } } },
          shell
        )
      ).toBe(1)
    })

    const unverifiable: [string, Partial<Scenario>][] = [
      ['off WSL, where the holder may be in a namespace this one cannot see', { wsl: false }],
      [
        'from a nested launcher that cannot see WSL /init',
        { processes: { '57': { ns: '[222]' } } }
      ],
      [
        'when the visible /init is nested below the /proc namespace',
        { processes: { '9': { ...WSL_INIT, nspid: '9\t1' }, '57': { ns: '[222]' } } }
      ],
      ['when this shell is nested below the /proc namespace', { selfNspid: '700\t3' }],
      [
        'when a process named like a session is not WSL /init',
        { processes: { '9': { ...WSL_INIT, argv0: '/usr/bin/fake' }, '57': { ns: '[222]' } } }
      ],
      [
        'when this /proc does not show our own namespace',
        { processes: { '9': { ...WSL_INIT, ns: '[444]' } } }
      ],
      [
        'when an unreadable link belongs to a process in a nested namespace (could be the lock one)',
        {
          processes: {
            '9': WSL_INIT,
            '57': { ns: '[222]' },
            '58': { ns: '[111]', unreadable: true, nspid: '58\t3' }
          }
        }
      ],
      [
        'when neither the link nor the status of one of our processes can be read',
        {
          processes: {
            '9': WSL_INIT,
            '57': { ns: '[222]' },
            '58': { ns: '[333]', unreadable: true, statusUnreadable: true }
          }
        }
      ],
      [
        'when the lock does not prove it is from this boot',
        { lock: { linuxPidNs: '[111]', machineIdentity: 'machine-a' } }
      ],
      ['when the lock names no machine', { lock: { bootId: 'boot-a', linuxPidNs: '[111]' } }]
    ]
    it.each(unverifiable)('stays unverifiable %s', (_why, change) => {
      expect(lockDead({ ...restartedDistro, ...change }, shell)).toBe(1)
    })

    describe('left by a container that was killed and started again', () => {
      const acquiredAt = '2026-01-01T00:00:10.250Z'
      const replaced: Scenario = {
        wsl: false,
        processes: { '1': { ns: '[222]' } },
        lock: { bootId: 'boot-a', linuxPidNs: '[111]', acquiredAt },
        probe: 'REFUSED',
        metadata: { runtimeId: 'r', pid: 4242, startedAt: Date.parse(acquiredAt) + 900 },
        slotReclaim: 0
      }

      it('is gone once the slot’s own server proved its holder dead and took it', () => {
        expect(lockDead(replaced, shell)).toBe(0)
        const root = roots.at(-1)!
        expect(readFileSync(join(root, 'asked'), 'utf8')).toBe(
          `--reclaim-stale-lock --data-root ${root} --yes\n`
        )
      })

      // The slot also refuses a socket outside the data root and a lock that changed hands meanwhile.
      it('stays held when the slot’s own server refuses, whatever the runtime record says', () => {
        expect(lockDead({ ...replaced, slotReclaim: 1 }, shell)).toBe(1)
      })

      const mayBeLive: [string, Partial<Scenario>][] = [
        // Two containers sharing the home: the live or paused one's socket answers.
        ['its socket answers', { probe: 'BUSY' }],
        ['its socket could not be checked', { probe: 'UNKNOWN' }],
        ['its socket is not visible here', { probe: 'MISSING_SOCK' }],
        ['it has not published its socket yet', { probe: 'BAD_META', metadata: undefined }],
        ['the slot is too old to check it, and would start serving', { oldBundle: true }],
        ['the lock is from another machine', { lock: { ...replaced.lock, machineIdentity: 'b' } }],
        ['the lock names no boot', { lock: { linuxPidNs: '[111]', acquiredAt } }]
      ]
      it.each(mayBeLive)('stays held, without asking the slot, when %s', (_why, change) => {
        expect(lockDead({ ...replaced, ...change }, shell)).toBe(1)
        expect(existsSync(join(roots.at(-1)!, 'asked'))).toBe(false)
      })
    })

    describe('launch-mutex owner left by a guard in a restarted instance', () => {
      const ended: MutexOwner = { boot: 'linux:boot-a:40/[111]', machine: 'machine-a' }
      it('is gone when no process is in its namespace, and the mutex wait reclaims it', () => {
        expect(lockDead(restartedDistro, shell, ended)).toBe(0)
        const guard = posixSlotLaunchGuardCommands({
          host: getRemoteHostPlatform('linux-x64'),
          lockPath: '/x/launch.lock',
          pidFile: '/x/pid',
          readinessFile: '/x/ready',
          slotBootTag: 'tag',
          crossNsProbe: 'echo UNKNOWN',
          launcher: '',
          server: '',
          standalone: ''
        }).join(' ')
        expect(guard).toContain(
          'apimes_studio_owner_ns_ended "$apimes_studio_of" "$apimes_studio_oh" "$apimes_studio_omid" && return 0;'
        )
      })
      it('stays held while a process of ours is in its namespace', () => {
        const processes = { '9': WSL_INIT, '900': { ns: '[111]' } }
        expect(lockDead({ ...restartedDistro, processes }, shell, ended)).toBe(1)
      })
      it.each<[string, MutexOwner]>([
        ['from another kernel boot', { ...ended, boot: 'linux:boot-b:40/[111]' }],
        ['from another machine', { ...ended, machine: 'machine-b' }],
        ['naming no namespace (an older guard)', { ...ended, boot: 'linux:boot-a:40' }],
        // Our namespace id, even under another instance's PID 1 start (an id the kernel reused):
        // the mutex loop's own PID check judges such an owner (apimes_studio_owner_here below).
        ['in our own namespace (its PID decides)', { ...ended, boot: 'linux:boot-a:40/[222]' }]
      ])('stays held %s', (_why, change) => {
        expect(lockDead(restartedDistro, shell, { ...ended, ...change })).toBe(1)
      })
      it('stays held when the owner file is on another device than / (orcad.lock on /)', () => {
        expect(lockDead(restartedDistro, shell, { ...ended, offRoot: true })).toBe(1)
      })
      it('stays held when this shell cannot read its own namespace', () => {
        expect(lockDead({ ...restartedDistro, pns: '' }, shell, ended)).toBe(1)
      })
      it('stays held off WSL', () => {
        expect(lockDead({ ...restartedDistro, wsl: false }, shell, ended)).toBe(1)
      })
    })

    it('is dead from an earlier boot whatever its namespace', () => {
      expect(lockDead({ ...restartedDistro, wsl: false, bootId: 'boot-b' }, shell)).toBe(0)
    })
  }
)

describeOnPosix('which launch-mutex owners the PID check judges', () => {
  const ours = 'linux:boot-a:900/[222]'
  /** 0 when the mutex loop judges an owner with this boot line by its PID and start time. */
  function ownerHere(owner: string, lboot = ours, pns = '[222]'): number {
    const commands = posixSlotLaunchGuardCommands({
      host: getRemoteHostPlatform('linux-x64'),
      lockPath: '/x/launch.lock',
      pidFile: '/x/pid',
      readinessFile: '/x/ready',
      slotBootTag: 'tag',
      crossNsProbe: 'echo UNKNOWN',
      launcher: '',
      server: '',
      standalone: ''
    }).join(' ')
    const definition = /apimes_studio_owner_here\(\) \{.*?; \}; \}; \};/u.exec(commands)?.[0]
    expect(definition).toBeDefined()
    expect(commands).toContain(
      '[ "$apimes_studio_omm" = 1 ] && apimes_studio_owner_here "$apimes_studio_oh"; }; then'
    )
    const script = `apimes_studio_lboot='${lboot}'; apimes_studio_pns='${pns}'; ${definition} apimes_studio_owner_here '${owner}'`
    return spawnSync('/bin/sh', ['-c', script]).status ?? -1
  }

  it('judges an owner of this instance by its PID', () => {
    expect(ownerHere(ours)).toBe(0)
  })

  it('judges an owner whose namespace id this instance reused by its PID, not never', () => {
    // A restarted instance's PID 1 starts later; its namespace may get the ended one's id back.
    expect(ownerHere('linux:boot-a:40/[222]')).toBe(0)
  })

  it.each([
    ['another boot', 'linux:boot-b:40/[222]', ours, '[222]'],
    ['another namespace', 'linux:boot-a:40/[111]', ours, '[222]'],
    ['an owner naming no namespace', 'linux:boot-a:40', ours, '[222]'],
    ['an unreadable namespace here', 'linux:boot-a:40/[222]', 'linux:boot-a:900', '']
  ])('leaves %s to the other rules', (_why, owner, lboot, pns) => {
    expect(ownerHere(owner, lboot, pns)).toBe(1)
  })
})
