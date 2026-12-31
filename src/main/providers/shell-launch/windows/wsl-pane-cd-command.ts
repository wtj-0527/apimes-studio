import { toLinuxPath } from '../../../../shared/file-access/wsl-paths'
import { quotePosixShell } from '../../../../shared/shell/launch/shell-argument-quoting'
import { orcaMarkerText } from '../../../../shared/branding/apimes-machine-names'

const DRIVE_PATH = /^([A-Za-z]):[/\\]/

// Last resort for every pane: a missing mount or folder must not close the terminal.
const HOME_FALLBACK = 'cd "$HOME" 2>/dev/null || cd /'

/**
 * Shell function: whether the folder just entered is on Windows drive `letter`. A distro can have a
 * folder of its own there or mount one over it. The kernel names the folder's mount through an open
 * file; where it doesn't (WSL 1), the folder counts as the drive's. Behind a symlink any drive will do.
 * A share mounted at the drive's own folder (`$1`), or behind a link there, counts too: WSL never
 * mounts network drives itself. The kernel writes a space in a mount's folder as \040.
 */
function onDriveFunction(letter: string): string {
  return `apimes_studio_unescape() {
  apimes_studio_todo=$1 apimes_studio_text=
  while :; do
    case "$apimes_studio_todo" in *\\\\[0-7][0-7][0-7]*) ;; *) break ;; esac
    apimes_studio_text=$apimes_studio_text\${apimes_studio_todo%%\\\\*} apimes_studio_todo=\${apimes_studio_todo#*\\\\}
    apimes_studio_char=$(printf "\\\\\${apimes_studio_todo%"\${apimes_studio_todo#???}"}x")
    apimes_studio_text=$apimes_studio_text\${apimes_studio_char%x} apimes_studio_todo=\${apimes_studio_todo#???}
  done
  apimes_studio_text=$apimes_studio_text$apimes_studio_todo
}
apimes_studio_on_drive() {
  apimes_studio_mount=$(while read -r apimes_studio_key apimes_studio_value; do
    [ "$apimes_studio_key" != mnt_id: ] || echo "$apimes_studio_value"
  done 2>/dev/null 9<. </proc/self/fdinfo/9)
  while read -r apimes_studio_id apimes_studio_parent apimes_studio_device apimes_studio_root apimes_studio_point apimes_studio_rest; do
    [ "$apimes_studio_id" = "$apimes_studio_mount" ] || continue
    apimes_studio_rest=\${apimes_studio_rest#* - }
    case "$apimes_studio_rest" in "cifs "*|"smb3 "*)
      apimes_studio_unescape "$apimes_studio_point"
      apimes_studio_point=$apimes_studio_text
      apimes_studio_real=$(cd "$1" && pwd -P)
      [ "$apimes_studio_real" = "$1" ] || case "$apimes_studio_real/" in "$apimes_studio_point"/*) return 0 ;; esac
      [ "$apimes_studio_point" = "$1" ]; return ;;
    esac
    case "$apimes_studio_rest" in "drvfs "*|"virtiofs "*|"9p "*aname=drvfs*) ;; *) return 1 ;; esac
    [ "$(pwd -P)" = "$PWD" ] || return 0
    [ "$apimes_studio_root" = / ] || return 1
    case "\${apimes_studio_rest#* }" in [${letter}${letter.toUpperCase()}]:*) ;; [A-Za-z]:*) return 1 ;; esac
    return 0
  done 2>/dev/null </proc/self/mountinfo
  return 0
}`
}

/**
 * `cd` that opens a WSL pane. A drive cwd asks the distro for its mount (`[automount] root` may not
 * be /mnt/), then tries the default /mnt/<letter> spelling, then $HOME. Other cwds are literal.
 */
export function buildWslPaneCdCommand(cwd: string | null): string {
  if (cwd === null) {
    // No drive cwd: keep the old /mnt/c start without asking the distro for a mount.
    return `{ cd /mnt/c 2>/dev/null || ${HOME_FALLBACK}; }`
  }
  const drive = DRIVE_PATH.exec(cwd)
  if (!drive) {
    return `cd ${quotePosixShell(cwd)}`
  }
  const letter = drive[1].toLowerCase()
  const upper = letter.toUpperCase()
  const defaultPath = toLinuxPath(cwd)
  const tail = defaultPath.slice(`/mnt/${letter}`.length) || '/'
  return `{ ${onDriveFunction(letter)}
apimes_studio_other=
apimes_studio_open() { cd "$1$2" 2>/dev/null || return 1; apimes_studio_on_drive "$1" || { apimes_studio_other=$PWD; return 1; }; }
{ apimes_studio_drive=$(wslpath -u '${upper}:\\' 2>/dev/null) && case "$apimes_studio_drive" in /*) ;; *) false ;; esac && apimes_studio_open "\${apimes_studio_drive%/}" ${quotePosixShell(tail)}; } ||
apimes_studio_open /mnt/${letter} ${quotePosixShell(tail)} || {
  if [ -n "$apimes_studio_other" ]; then
    printf '%s\\n' "APIMes Studio did not open $apimes_studio_other: in this WSL distro it is not the folder on your Windows drive ${upper}:. Starting in your home folder." >&2
  else
    echo "${orcaMarkerText('Orca')} could not open the project folder in this WSL distro; starting in your home folder." >&2
  fi
  ${HOME_FALLBACK}
}; }`
}
