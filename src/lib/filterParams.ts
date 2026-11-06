import type { Category, Tag } from '../types'

export function readPage(params: URLSearchParams): number {
  const raw = Number(params.get('page') ?? 1)
  return Number.isSafeInteger(raw) && raw > 0 ? raw : 1
}

export function findTaxonomy<T extends Category | Tag>(items: T[], value: string): T | undefined {
  return items.find((item) => item.slug === value || item.id === value)
}

export function changeFilter(
  params: URLSearchParams,
  key: string,
  values: string[],
): URLSearchParams {
  const next = new URLSearchParams(params)
  next.delete(key)
  values.forEach((value) => { if (value) next.append(key, value) })
  next.delete('page')
  return next
}
