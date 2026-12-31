import { saveComputerCliScreenshot } from '../computer/computer-format'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'
import { resultAsWritten } from './apimes-result-as-written'

export function printResult<TResult>(
  response: RuntimeRpcSuccess<TResult>,
  json: boolean,
  formatter: (value: TResult) => string
): void {
  // Why: pretty output named a captured screenshot's size and dropped the image, so nothing could open it (#67862).
  const saved = saveComputerCliScreenshot(response)
  if (json) {
    console.log(JSON.stringify({ ...saved, result: resultAsWritten(saved.result) }, null, 2))
    return
  }
  console.log(formatter(resultAsWritten(saved.result)))
}
