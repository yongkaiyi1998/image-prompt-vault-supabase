import type { SupabaseClient } from '@supabase/supabase-js'
import { galleryThumbnailPath, thumbnailSize, THUMBNAIL_QUALITY } from './galleryThumbnailModel'

export interface ThumbnailImage { id: string; storage_bucket: string; storage_path: string }
interface Dimensions { width: number; height: number }
export interface ThumbnailCodec {
  dimensions: (blob: Blob) => Promise<Dimensions>
  encode: (blob: Blob, size: Dimensions) => Promise<Blob>
}
export const browserThumbnailCodec: ThumbnailCodec = {
  async dimensions(blob) {
    const image = await createImageBitmap(blob)
    try { return { width: image.width, height: image.height } } finally { image.close() }
  },
  async encode(blob, size) {
    const image = await createImageBitmap(blob)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = size.width; canvas.height = size.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Canvas unavailable')
      context.drawImage(image, 0, 0, size.width, size.height)
      return await new Promise<Blob>((resolve, reject) => canvas.toBlob(result => result?.type === 'image/webp' ? resolve(result) : reject(new Error('WebP encoding unavailable')), 'image/webp', THUMBNAIL_QUALITY))
    } finally { image.close() }
  },
}
async function validThumbnail(blob: Blob, size: Dimensions, codec: ThumbnailCodec) {
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  if (blob.type !== 'image/webp' || String.fromCharCode(...header.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...header.slice(8, 12)) !== 'WEBP') return false
  try {
    const actual = await codec.dimensions(blob)
    return actual.width === size.width && actual.height === size.height
  } catch { return false }
}
export interface ThumbnailResult {
  id: string
  status: 'created' | 'skipped' | 'failed'
  originalBytes: number
  thumbnailBytes: number
  reason?: string
}
class ThumbnailError extends Error {}
const missing = (error: { status?: number; statusCode?: string | number } | null) => ['404', 'NoSuchKey', 'not_found'].includes(String(error?.statusCode ?? error?.status))
// No upserts, deletes or automatic retries. A subsequent explicit run verifies
// an upload whose acknowledgement was lost, then skips it if valid.
export async function ensureGalleryThumbnail(client: SupabaseClient, image: ThumbnailImage, original?: Blob, codec = browserThumbnailCodec): Promise<ThumbnailResult> {
  if (!['prompt-images', 'prompt-images-private'].includes(image.storage_bucket)) throw new ThumbnailError('Invalid Gallery bucket')
  const path = galleryThumbnailPath(image.id), storage = client.storage.from(image.storage_bucket)
  const source = original ? { data: original, error: null } : await storage.download(image.storage_path)
  if (source.error || !source.data) throw new ThumbnailError('Original download failed')
  let size: Dimensions
  try { const dimensions = await codec.dimensions(source.data); size = thumbnailSize(dimensions.width, dimensions.height) }
  catch { throw new ThumbnailError('Original image cannot be decoded in this browser') }
  const existing = await storage.download(path)
  if (!existing.error && existing.data) {
    if (!await validThumbnail(existing.data, size, codec)) throw new ThumbnailError('Existing thumbnail is invalid; retained for owner review')
    return { id: image.id, status: 'skipped', originalBytes: source.data.size, thumbnailBytes: existing.data.size }
  }
  if (!missing(existing.error)) throw new ThumbnailError('Thumbnail availability check failed; no upload attempted')
  const thumbnail = await codec.encode(source.data, size)
  if (!await validThumbnail(thumbnail, size, codec)) throw new ThumbnailError('Generated thumbnail failed validation')
  const uploaded = await storage.upload(path, thumbnail, { contentType: 'image/webp', cacheControl: '0', upsert: false })
  if (uploaded.error || uploaded.data?.path !== path) throw new ThumbnailError('Thumbnail upload unconfirmed; rerun to verify, never overwrite')
  return { id: image.id, status: 'created', originalBytes: source.data.size, thumbnailBytes: thumbnail.size }
}
export interface ThumbnailSummary {
  total: number
  created: number
  skipped: number
  failed: number
  originalBytes: number
  thumbnailBytes: number
  results: ThumbnailResult[]
}
export async function processGalleryThumbnails(client: SupabaseClient, progress: (summary: ThumbnailSummary) => void = () => {}, codec = browserThumbnailCodec) {
  const admin = await client.rpc('is_admin')
  if (admin.error || admin.data !== true) throw new Error('Administrator access required')
  const images: ThumbnailImage[] = []
  for (let offset = 0; ; offset += 100) {
    const page = await client.from('prompt_images').select('id,storage_bucket,storage_path').order('id').range(offset, offset + 99)
    if (page.error || !page.data) throw new Error('Image inventory failed; no uploads started')
    images.push(...page.data)
    if (page.data.length < 100) break
  }
  const summary: ThumbnailSummary = { total: images.length, created: 0, skipped: 0, failed: 0, originalBytes: 0, thumbnailBytes: 0, results: [] }
  progress({ ...summary })
  for (const image of images) {
    let result: ThumbnailResult
    try { result = await ensureGalleryThumbnail(client, image, undefined, codec) }
    catch (error) { result = { id: image.id, status: 'failed', originalBytes: 0, thumbnailBytes: 0, reason: error instanceof ThumbnailError ? error.message : 'Thumbnail conversion unconfirmed; rerun to verify' } }
    summary.results.push(result); summary[result.status]++
    // Byte totals compare successful/skipped pairs only, never count failed
    // originals as zero-byte thumbnails or claim a misleading saving.
    summary.originalBytes += result.originalBytes; summary.thumbnailBytes += result.thumbnailBytes
    progress({ ...summary, results: [...summary.results] })
  }
  return summary
}