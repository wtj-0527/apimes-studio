import { updaterCodedMessage } from '../../../shared/updater/updater-failure-copy'
import { homedir } from 'node:os'
import { getMacUpdateRunningInstances } from './macos-update-running-instances'
import { setMacInstallPreflightInProgress } from './updater-mac-install'
import { macCoordinationRoots } from '../../../shared/remote-runtime/serve-supervisor/serve-bundle-coordination'
import { recordUpdaterLifecycle } from '../updater-lifecycle-diagnostics'
import {
  recoverMacBrowserSidecars,
  describeMacUpdateBlockers
} from './mac-browser-sidecar-recovery'
import {
  incompatibleMacService,
  parkServeSupervisorsForInstall,
  serveInstallRefusalMessage
} from '../lifecycle/serve-supervisor-install-park'
import { UpdaterPackageRecovery } from '../linux-package/updater-package-recovery'

export abstract class UpdaterMacInstallPreflight extends UpdaterPackageRecovery {
  protected async macServiceBlocksUpdate(blockers?: number[]): Promise<boolean> {
    if (process.platform !== 'darwin' || !process.execPath.includes('.app/Contents/MacOS/')) {
      return false
    }
    const instances = await describeMacUpdateBlockers(
      process.execPath,
      blockers ?? (await getMacUpdateRunningInstances())
    )
    const services = instances.filter(({ kind }) => kind === 'server' || kind === 'browser')
    return incompatibleMacService(
      process.execPath,
      macCoordinationRoots(homedir()),
      services.map(({ pid }) => pid)
    )
  }

  private refuseIncompatibleService(version: string): false {
    this.resetQuitForUpdateState()
    this.sendToMainWindow('updater:quitAndInstallAborted')
    this.sendInstallFailureStatus({
      state: 'error',
      version,
      retryAction: 'install',
      ...updaterCodedMessage('macServiceRestart')
    })
    return false
  }

  protected async preflightMacInstall(pendingVersion: string): Promise<boolean> {
    if (process.platform !== 'darwin') {
      return true
    }
    setMacInstallPreflightInProgress(true)
    let blockers: number[]
    try {
      blockers = await getMacUpdateRunningInstances()
      blockers = await recoverMacBrowserSidecars(process.execPath, blockers)
      if (await this.macServiceBlocksUpdate(blockers)) {
        return this.refuseIncompatibleService(pendingVersion)
      }
    } catch {
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      this.sendInstallFailureStatus({
        state: 'error',
        version: pendingVersion,
        retryAction: 'install',
        message:
          'Could not check for other running Orca instances. Orca remains open. Try again. If the check keeps failing, close the other Orca instances and background orca serve servers, then quit Orca to let the update install on exit. Reopen Orca afterwards.'
      })
      recordUpdaterLifecycle('macos_running_instances_check_failed')
      return false
    }
    // The desktop parks even with no blockers so its commit also holds helpers started later.
    // A supervised serve is itself its supervisor's child, which a blocker-free park would stop.
    const park =
      blockers.length > 0 || this.updateInstallMode === 'interactive'
        ? await parkServeSupervisorsForInstall(process.execPath, blockers, {
            roots: macCoordinationRoots(homedir()),
            listBlockers: () => getMacUpdateRunningInstances()
          })
        : null
    // Registered serve supervisors can park their servers; other blockers remain refused.
    // Only a bundle that cannot be resolved refuses with no pids, and then nothing can block it.
    if (park?.kind === 'refused' && park.pids.length > 0) {
      if (park.reason === 'legacy-service') {
        return this.refuseIncompatibleService(pendingVersion)
      }
      const instances = await describeMacUpdateBlockers(process.execPath, park.pids)
      this.resetQuitForUpdateState()
      this.sendToMainWindow('updater:quitAndInstallAborted')
      this.sendInstallFailureStatus({
        state: 'error',
        version: pendingVersion,
        retryAction: 'install',
        message: serveInstallRefusalMessage(park),
        installBlock: {
          reason: park.reason === 'unregistered' ? 'running-instances' : park.reason,
          instances
        }
      })
      recordUpdaterLifecycle('macos_install_blocked_by_running_instances', {
        pids: park.pids.slice(0, 10).join(', '),
        count: park.pids.length,
        reason: park.reason
      })
      return false
    }

    return true
  }
}
