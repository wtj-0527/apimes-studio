/** Managed launches alone enable idle exit and name the activation fence that keeps updates/rollbacks alive.
 * Dependency-free so the orcad launcher can read it. */
export const APIMES_DAEMON_MANAGED_ACTIVATION_ROOT_ENV =
  'APIMES_STUDIO_DAEMON_MANAGED_ACTIVATION_ROOT'

/** Host login env naming a machine's own managed-server data on a shared home; clones copy /etc/machine-id. */
export const APIMES_STUDIO_MACHINE_NAME_ENV = 'APIMES_STUDIO_MACHINE_NAME'
