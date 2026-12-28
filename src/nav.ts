import { HouseIcon, SettingsIcon, type LucideIcon } from 'lucide-react'
import type { LinkProps } from '@tanstack/react-router'

/** The app's main places, in order: a sidebar on a computer, a tab bar on a phone. Keep it to five. */
export const NAV: readonly { to: NonNullable<LinkProps['to']>; label: string; icon: LucideIcon }[] = [
  { to: '/', label: 'Home', icon: HouseIcon },
  { to: '/settings', label: 'Settings', icon: SettingsIcon },
]
