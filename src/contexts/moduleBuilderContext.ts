import { createContext, useContext } from 'react'
import type { BuilderEntry } from '../lib/builderState'

export interface BuilderValue {
  entries: BuilderEntry[]
  toggle: (id: string) => void
  move: (id: string, direction: number) => void
  edit: (id: string, content: string) => void
  reset: (id: string) => void
  refreshImages: () => void
  retry: () => void
  storageError: boolean
}
export const ModuleBuilderContext = createContext<BuilderValue | null>(null)
export function useModuleBuilder() {
  const context = useContext(ModuleBuilderContext)
  if (!context) throw new Error('Builder must be used inside Modules')
  return context
}
