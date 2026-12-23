import { orcaFileName } from '../../../../shared/branding/apimes-machine-names'

// Keep the fallback path independent of user-directory length.
export const SHORT_DAEMON_SOCKET_DIR_PREFIX = `/tmp/.${orcaFileName('orca-daemon-')}`
