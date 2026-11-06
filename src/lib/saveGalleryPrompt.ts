import type { SupabaseClient } from '@supabase/supabase-js'
import type { PromptImage, PromptInput } from '../types'
import { slugifyTag } from './tagSelection'

// Fixed codes only: never include upstream messages, details, hints or payloads.
const diagnosticCodes = new Set(['22001', '22003', '22007', '22023', '22P02', '23502', '23503', '23505', '23514', '40001', '40P01', '42501', 'P0001', 'P0002', 'PGRST202', 'PGRST204'])
export class GallerySaveError extends Error {
  readonly code?: string
  constructor(message: string, public recoveryRequired: boolean, public promptId: string, error?: unknown) {
    const candidate = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    const code = typeof candidate === 'string' && diagnosticCodes.has(candidate) ? candidate : undefined
    super(message + (code ? ' 錯誤代碼：' + code : ''))
    this.code = code
  }
}
interface SaveInput {
  id?: string
  expectedRevision?: number
  form: PromptInput
  existingImages: PromptImage[]
  pendingImages: { file: File }[]
  removedImageIds: string[]
  newTagNames: string[]
}
const definiteRejection = (error: unknown) => Boolean(error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' && /^(23[0-9A-Z]{3}|22[0-9A-Z]{3}|40001|40P01|42501|P0001|P0002)$/.test(error.code))
const warning = '已移除圖片的檔案仍保留於私密儲存空間；確認沒有紀錄引用後才能另行清理。'
export async function saveGalleryPrompt(client: SupabaseClient, input: SaveInput) {
  const promptId = input.id ?? crypto.randomUUID()
  if (input.id && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision! < 1)) throw new Error('缺少資料版本，請重新載入。')
  const images = input.existingImages.filter(image => !input.removedImageIds.includes(image.id)).map(({ id, storage_bucket, storage_path, alt_text }) => ({ id, storage_bucket, storage_path, alt_text }))
  if (images.length + input.pendingImages.length > 5) throw new Error('每個提示詞最多 5 張圖片。')
  for (const { file } of input.pendingImages) {
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'].includes(file.type) || file.size < 1 || file.size > 10485760) throw new Error('圖片格式或大小不符。')
  }
  const uploadedImages: Array<{ id: string; storage_bucket: string; storage_path: string; file: File }> = []
  try {
    for (const { file } of input.pendingImages) {
      const id = crypto.randomUUID(), storage_path = `${promptId}/${id}`
      const upload = await client.storage.from('prompt-images-private').upload(storage_path, file, { contentType: file.type, upsert: false, cacheControl: '0' })
      if (!upload || upload.error) throw upload?.error ?? new Error('Missing upload acknowledgement')
      images.push({ id, storage_bucket: 'prompt-images-private', storage_path, alt_text: input.form.title.trim() })
      uploadedImages.push({ id, storage_bucket: 'prompt-images-private', storage_path, file })
    }
    const { tag_ids, ...form } = input.form
    const response = await client.rpc('save_gallery_prompt', {
      p_id: promptId, p_expected: input.id ? input.expectedRevision : 0,
      p_data: { ...form, title: form.title.trim(), content: form.content.trim(), description: form.description.trim(), category_id: form.category_id || null },
      p_tag_ids: [...new Set(tag_ids)], p_new_tags: input.newTagNames.map(name => ({ name: name.trim(), slug: slugifyTag(name) })), p_images: images,
    })
    if (response.error) throw response.error
    if (response.data?.prompt_id !== promptId || !Number.isSafeInteger(response.data?.revision) || response.data.revision < 1) throw new Error('Missing save acknowledgement')
    const warnings = response.data.retained_images ? [warning] : []
    // Only after confirmed metadata commit: thumbnail RLS requires a parent row.
    // Thumbnail failure must never replay or misreport a successful metadata save.
    for (const image of uploadedImages) {
      try {
        const { ensureGalleryThumbnail } = await import('./galleryThumbnails')
        await ensureGalleryThumbnail(client, image, image.file)
      } catch { warnings.push('縮圖尚未完成，圖庫將使用原圖；可至管理頁重試。圖片 ID：' + image.id) }
    }
    return { promptId, warnings }
  } catch (error) {
    // No replay, reverse moves or deletion: the one RPC may have committed even
    // when its acknowledgement was lost. Uploaded orphans remain in private Storage.
    const rejected = definiteRejection(error)
    throw new GallerySaveError(rejected ? '儲存被拒絕；請重新載入並確認版本、欄位與圖片。已上傳的檔案未自動刪除。' : '儲存結果未確認；請重新載入並核對此提示詞後再操作。未自動重試或刪除圖片。', !rejected, promptId, error)
  }
}
export async function deleteGalleryPrompt(client: SupabaseClient, id: string, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 1) throw new Error('缺少資料版本，請重新載入。')
  try {
    const response = await client.rpc('delete_gallery_prompt', { p_id: id, p_expected: revision })
    if (response.error) throw response.error
    if (response.data?.prompt_id !== id || response.data?.deleted !== true) throw new Error('Missing delete acknowledgement')
    return { promptId: id, warnings: response.data.retained_images ? [warning] : [] }
  } catch {
    throw new GallerySaveError('刪除未確認；請重新載入核對。未自動重試或刪除圖片檔案。', true, id)
  }
}
