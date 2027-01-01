import { TransferLine } from '../../components/transfer/TransferLine'
import type { MobileSpeechModel } from '../mobile-dictation-setup'

/** Computers before this line existed report 90% for the whole rest of the download. */
const OLD_HOST_LAST_PROGRESS = 0.9

/** A speech model on its way to the computer, which reports the part that arrived. */
export function ModelDownloadLine({ model }: { model: MobileSpeechModel }): React.JSX.Element {
  const total = model.sizeBytes ?? 0
  const progress = model.progress ?? 0
  return (
    <TransferLine
      bytes={Math.round(progress * total)}
      total={total}
      percentOnly={progress === OLD_HOST_LAST_PROGRESS}
    />
  )
}
