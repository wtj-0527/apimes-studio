// The CLI's entry: packaged files keep their source path, and a package must not carry upstream's name.
export { APIMES_DAEMON_LOCK_FILE_NAME } from '../../orcad/instance-lock/orcad-instance-lock'
export { readOrcadInstanceLockRecord } from '../../orcad/instance-lock/orcad-instance-lock-record'
export { compareOrcadProcessIdentity } from '../../orcad/instance-lock/orcad-process-start-time'
