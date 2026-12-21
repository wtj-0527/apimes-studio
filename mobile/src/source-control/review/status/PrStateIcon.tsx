import { createElement } from 'react'
import type { AppIconProps } from '../../../components/icons/app-icons'
import { prStateIcon } from './pr-state-token'

export function PrStateIcon({ state, ...props }: { state: string } & AppIconProps) {
  return createElement(prStateIcon(state), props)
}
