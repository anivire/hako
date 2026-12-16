import { RiAddCircleFill, RiServerFill, RiStackFill } from '@remixicon/react'

export const NAV = [
  { key: 'servers', to: '/', end: true, icon: RiServerFill },
  { key: 'newServer', to: '/servers/new', end: true, icon: RiAddCircleFill },
  { key: 'packs', to: '/packs', end: false, icon: RiStackFill },
] as const

export type NavKey = (typeof NAV)[number]['key']
