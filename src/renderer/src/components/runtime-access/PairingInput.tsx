import { Input } from '@/components/ui/input'
import { pairingTextFromPaste } from '../../../../shared/remote-runtime/pairing/pairing'

/** Keeps only the code or link from a paste, before the field drops the line breaks around it. */
export function PairingInput({
  onValueChange,
  ...props
}: Omit<React.ComponentProps<typeof Input>, 'onChange' | 'onPaste'> & {
  onValueChange: (value: string) => void
}): React.JSX.Element {
  return (
    <Input
      {...props}
      autoComplete="off"
      spellCheck={false}
      onChange={(event) => onValueChange(event.target.value)}
      onPaste={(event) => {
        const found = pairingTextFromPaste(event.clipboardData.getData('text'))
        if (found) {
          event.preventDefault()
          onValueChange(found)
        }
      }}
    />
  )
}
