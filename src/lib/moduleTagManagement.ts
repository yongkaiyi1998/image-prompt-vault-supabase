import type { SupabaseClient } from '@supabase/supabase-js'
import type { Tag } from '../types'
import { normalizeTagName } from './tagSelection'

export interface ModuleTagUsage extends Tag { usageCount: number }
const fields = 'id,name,slug,created_at,module_tag_links(count)'
const PAGE_SIZE = 500
export class ModuleTagMutationError extends Error {
  constructor(message: string, public needsReview = false) { super(message) }
}
function parseUsage(value: unknown): ModuleTagUsage {
  const row = value as Tag & { module_tag_links?: { count: number }[] }
  const count = row?.module_tag_links?.[0]?.count
  if (!row || typeof row.id !== 'string' || typeof row.name !== 'string' || typeof row.slug !== 'string' || !Array.isArray(row.module_tag_links) || row.module_tag_links.length !== 1 || !Number.isSafeInteger(count) || count! < 0) throw new Error('無法確認模組標籤的關聯數，請重新整理。')
  // The junction PK is (module_id, tag_id): count equals distinct Modules per tag.
  return { id: row.id, name: row.name, slug: row.slug, created_at: row.created_at, usageCount: count! }
}
export async function readModuleTags(client: SupabaseClient, signal?: AbortSignal) {
  const tags: ModuleTagUsage[] = []
  for (let offset = 0; ; offset += PAGE_SIZE) {
    let query = client.from('module_tags').select(fields).order('name').order('id').range(offset, offset + PAGE_SIZE - 1)
    if (signal) query = query.abortSignal(signal)
    const result = await query
    if (result.error || !Array.isArray(result.data)) throw new Error('模組標籤載入失敗，請確認權限後重新整理。')
    tags.push(...result.data.map(parseUsage))
    if (result.data.length < PAGE_SIZE) return tags
  }
}
export async function readModuleTag(client: SupabaseClient, id: string) {
  const result = await client.from('module_tags').select(fields).eq('id', id).maybeSingle()
  if (result.error) throw new Error('無法重新確認標籤與關聯數；未執行刪除。')
  return result.data ? parseUsage(result.data) : null
}
export function moduleTagName(value: string, tags: Pick<Tag, 'id' | 'name'>[], exceptId?: string) {
  const name = value.trim().replace(/\s+/g, ' ')
  if (!name || name.length > 40) throw new ModuleTagMutationError('標籤名稱須為 1–40 個字。')
  if (tags.some(tag => tag.id !== exceptId && normalizeTagName(tag.name) === normalizeTagName(name))) throw new ModuleTagMutationError('已有相同名稱的模組標籤。')
  return name
}
function mutationResult(result: { data: unknown; error: { code?: string } | null }, id?: string) {
  if (result.error) {
    if (result.error.code === '23505') throw new ModuleTagMutationError('已有相同名稱的模組標籤。')
    if (result.error.code === '42501') throw new ModuleTagMutationError('操作被拒絕，請確認管理員權限。')
    if (/^(22|23)[0-9A-Z]{3}$/.test(result.error.code ?? '')) throw new ModuleTagMutationError('操作被拒絕，請確認標籤名稱與資料。')
    throw new ModuleTagMutationError('操作結果未確認；請重新整理核對後再操作，未自動重試。', true)
  }
  if (Array.isArray(result.data) && !result.data.length) throw new ModuleTagMutationError('標籤已變更、刪除或無權修改；請重新整理後再操作。', true)
  if (!Array.isArray(result.data) || result.data.length !== 1 || typeof result.data[0]?.id !== 'string' || (id && result.data[0].id !== id)) throw new ModuleTagMutationError('操作結果未確認；請重新整理核對，未自動重試。', true)
  return result.data[0] as Tag
}
async function mutate(action: () => PromiseLike<{ data: unknown; error: { code?: string } | null }>, id?: string) {
  try { return mutationResult(await action(), id) }
  catch (reason) {
    if (reason instanceof ModuleTagMutationError) throw reason
    throw new ModuleTagMutationError('操作結果未確認；請重新整理核對，未自動重試。', true)
  }
}
export async function createModuleTag(client: SupabaseClient, value: string, tags: Tag[]) {
  const name = moduleTagName(value, tags)
  return mutate(() => client.from('module_tags').insert({ name, slug: crypto.randomUUID() }).select('id,name,slug,created_at'))
}
export async function renameModuleTag(client: SupabaseClient, tag: Tag, value: string, tags: Tag[]) {
  const name = moduleTagName(value, tags, tag.id)
  if (name === tag.name) return tag
  // Stable ID and slug preserve Library filters and all junction references.
  return mutate(() => client.from('module_tags').update({ name }).eq('id', tag.id).eq('name', tag.name).select('id,name,slug,created_at'), tag.id)
}
export async function deleteModuleTag(client: SupabaseClient, expected: ModuleTagUsage) {
  const fresh = await readModuleTag(client, expected.id)
  if (!fresh || fresh.name !== expected.name || fresh.usageCount !== expected.usageCount) throw new ModuleTagMutationError('標籤或關聯數已變更；請重新整理後再次確認刪除。', true)
  // Recheck after confirmation, then guard against a concurrent rename. The
  // current contract cannot atomically guard association changes before DELETE.
  return mutate(() => client.from('module_tags').delete().eq('id', fresh.id).eq('name', fresh.name).select('id'), fresh.id)
}
