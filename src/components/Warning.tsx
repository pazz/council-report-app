import type { ReactNode } from 'react'
import { Icon } from './Icon'

// Something that needs attention: amber, and always with its sign.
export const Warning = ({ children }: { children: ReactNode }) => (
  <p className="warn">
    <Icon name="warning" />
    <span>{children}</span>
  </p>
)
