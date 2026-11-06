import { UUID, type ModuleRecord } from './moduleModel'

export const SELECTION_KEY = 'module-builder-selection-v1'
export interface BuilderEntry {
  id: string
  module?: ModuleRecord
  edited?: string
  sourceChanged?: boolean
  error?: string
  missing?: boolean
}
// Revalidation updates the source without replacing a user's temporary draft.
export function revalidateEntry(entry: BuilderEntry, module: ModuleRecord): BuilderEntry {
  const dirty = entry.edited !== undefined && entry.edited !== entry.module?.content
  return {
    ...entry, module, error: undefined, missing: false,
    edited: dirty ? entry.edited : undefined,
    sourceChanged: dirty && entry.edited !== module.content && Boolean(entry.sourceChanged || entry.module?.content !== module.content),
  }
}
export function restoreSelection(raw: string | null): BuilderEntry[] {
  try {
    const ids: unknown = JSON.parse(raw ?? '[]')
    if (!Array.isArray(ids)) return []
    return [...new Set(ids.filter((id): id is string => typeof id === 'string' && UUID.test(id)))].map(id => ({ id }))
  } catch { return [] }
}
export function selectionJSON(entries: BuilderEntry[]) {
  return JSON.stringify(entries.map(entry => entry.id))
}
export function moveEntry(entries: BuilderEntry[], id: string, direction: number) {
  const index = entries.findIndex(entry => entry.id === id), target = index + direction
  if (index < 0 || target < 0 || target >= entries.length) return entries
  const next = [...entries]
  ;[next[index], next[target]] = [next[target], next[index]]
  return next
}
// Keep original whitespace, Chinese characters, and deliberately empty edits.
export function assemblePrompt(entries: BuilderEntry[]) {
  return entries.filter(entry => entry.module && !entry.missing)
    .map(entry => entry.edited ?? entry.module!.content ?? '').join('\n\n---\n\n')
}
export function repeatedTypes(entries: BuilderEntry[]) {
  const types = entries.flatMap(entry => entry.module && !entry.missing ? [entry.module.module_type] : [])
  return [...new Set(types.filter((type, index) => types.indexOf(type) !== index))]
}
