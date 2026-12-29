import { resultAsWritten } from './apimes-result-as-written'
import { formatBrowserActionEffects } from '../browser/browser-format'
import { saveComputerCliScreenshot } from '../computer/computer-format'
import type { RuntimeRpcSuccess } from '../../shared/remote-runtime/rpc/runtime-rpc-envelope'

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
  const shown = resultAsWritten(saved.result)
  console.log(formatter(shown) + formatBrowserActionEffects(shown))
}
