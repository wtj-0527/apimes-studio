import { createHash } from 'node:crypto'
import { realpath } from 'node:fs/promises'
import { readOsMachineId } from '../apimes/apimes/apimes-machine-id'

// Its own salt, so it can't be matched to the machine id sent at sign-in, and the account, so two
// accounts on one computer can't be told to share it.
const SALT = 'APIMes Studio install\0'

/** The same for one account in one data folder on one machine after its data is wiped; null when the OS gives no usable
 *  machine id. Only ever joins two rows of one computer. */
export async function installMark(
  userDataPath: string,
  accountId: string,
  readMachineId: () => Promise<string | null> = readOsMachineId
): Promise<string | null> {
  const id = await readMachineId()
  if (!id) {
    return null
  }
  const folder = await realpath(userDataPath).catch(() => userDataPath)
  const named = process.platform === 'win32' ? folder.toLowerCase() : folder
  return createHash('sha256').update(`${SALT}${accountId}\0${id}\0${named}`).digest('hex')
}
