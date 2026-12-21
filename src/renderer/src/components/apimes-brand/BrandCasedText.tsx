// APIMes fork layer (docs/apimes/FORK.md): uppercase headings turn the product name into "APIMES";
// the name keeps its own casing there.
import { Fragment } from 'react'
import { APIMES_PRODUCT_NAME } from '../../../../shared/branding/apimes-brand'

export function BrandCasedText({ text }: { text: string }): React.JSX.Element {
  const [first = '', ...rest] = text.split(APIMES_PRODUCT_NAME)
  let offset = first.length
  return (
    <>
      {first}
      {rest.map((part) => {
        const start = offset
        offset += APIMES_PRODUCT_NAME.length + part.length
        return (
          <Fragment key={start}>
            <span className="normal-case">{APIMES_PRODUCT_NAME}</span>
            {part}
          </Fragment>
        )
      })}
    </>
  )
}
