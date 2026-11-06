import type { ModuleImage, ModuleRecord } from './moduleModel'
import type { Tag } from '../types'

export interface ModulePage {
  data: ModuleRecord[]
  pagination: { page: number; page_size: number; total: number }
  image_urls_expire_at: string
}
export interface ModuleTaxonomy { types: readonly string[]; tags: Tag[] }
export interface ModuleDetail { data: ModuleRecord; image_urls_expire_at: string }
export interface ModuleImages { data: { id: string; module_images: ModuleImage[] }; image_urls_expire_at: string }
export class PublicModuleError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export async function fetchPublicModule<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api/modules${path}`, { cache: 'no-store', credentials: 'omit', signal })
  const body = await response.json().catch(() => { throw new Error('模組服務未回傳 JSON，請確認本機 API 服務已啟動') })
  if (!response.ok) throw new PublicModuleError(body.error?.message || '模組載入失敗', response.status)
  return body as T
}
export function moduleQuery(params: URLSearchParams) {
  const next = new URLSearchParams()
  for (const key of ['q', 'type', 'sort', 'page']) {
    const value = params.get(key)
    if (value) next.set(key, value)
  }
  params.getAll('tag').forEach(tag => next.append('tag', tag))
  next.set('page_size', '12')
  return next
}
