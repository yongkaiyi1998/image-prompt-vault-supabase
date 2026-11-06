import type { SupabaseClient } from '@supabase/supabase-js'
import { browserThumbnailCodec, type ThumbnailCodec } from './galleryThumbnails'
import { thumbnailSize } from './galleryThumbnailModel'

interface ImageRef {
  id: string; module_id: string; storage_bucket: string; storage_path: string; thumbnail_path: string | null
}
interface Size { width: number; height: number }
export interface ModuleThumbnailCheck {
  image: ImageRef
  status: 'replace' | 'skipped' | 'failed'
  reason?: string
  originalBytes?: number; currentBytes?: number; targetBytes?: number
  originalHash?: string; currentHash?: string; targetHash?: string
  sourceSize?: Size; currentSize?: Size; targetSize?: Size
  currentMime?: string
}
export interface ModuleThumbnailPlan {
  totalDiscovered: number
  pendingIds: string[]
  results: ModuleThumbnailCheck[]
}
export interface ModuleThumbnailBackup {
  check: ModuleThumbnailCheck
  previous: Blob
}
export type SaveModuleThumbnailBackup = (backup: ModuleThumbnailBackup) => Promise<Blob>
const columns = 'id,module_id,storage_bucket,storage_path,thumbnail_path'
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
class MaintenanceError extends Error {}
function fail(message: string): never { throw new MaintenanceError(message) }
async function admin(client: SupabaseClient) {
  const user = await client.auth.getUser()
  if (user.error || !user.data.user) fail('Authenticated Admin required')
  const result = await client.rpc('is_admin')
  if (result.error || result.data !== true) fail('Authenticated Admin required')
}
function validRef(image: ImageRef) {
  if (!uuid.test(image.id) || !uuid.test(image.module_id)
    || !['module-images', 'module-images-private'].includes(image.storage_bucket)
    || image.storage_path !== image.module_id + '/' + image.id + '/original'
    || (image.thumbnail_path !== null && image.thumbnail_path !== image.module_id + '/' + image.id + '/thumbnail')) fail('Invalid Module image reference')
}
async function hash(blob: Blob) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())), value => value.toString(16).padStart(2, '0')).join('')
}
// Installed storage-js supports these options without changing the object path or authorization.
// A nonce addresses CDN cache keys; no-store addresses the browser HTTP cache.
async function download(client: SupabaseClient, image: ImageRef, path: string) {
  return client.storage.from(image.storage_bucket).download(path,
    { cacheNonce: crypto.randomUUID() }, { cache: 'no-store', signal: AbortSignal.timeout(15000) })
}
function sameRef(a: ImageRef, b: ImageRef) {
  return columns.split(',').every(key => a[key as keyof ImageRef] === b[key as keyof ImageRef])
}
async function webp(blob: Blob, size: Size, codec: ThumbnailCodec) {
  const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer())
  if (blob.type !== 'image/webp' || String.fromCharCode(...header.slice(0, 4)) !== 'RIFF' || String.fromCharCode(...header.slice(8, 12)) !== 'WEBP') return false
  try { const decoded = await codec.dimensions(blob); return decoded.width === size.width && decoded.height === size.height } catch { return false }
}
async function inspect(client: SupabaseClient, image: ImageRef, codec: ThumbnailCodec) {
  validRef(image)
  if (!image.thumbnail_path) fail('No referenced thumbnail; retained without changes')
  const source = await download(client, image, image.storage_path)
  if (source.error || !source.data) fail('Original missing or inaccessible; current thumbnail retained')
  let sourceSize: Size
  try { sourceSize = await codec.dimensions(source.data) } catch { return fail('Original cannot be decoded; current thumbnail retained') }
  if (sourceSize.width * sourceSize.height > 40000000) fail('Original exceeds existing 40MP browser limit; retained')
  const targetSize = thumbnailSize(sourceSize.width, sourceSize.height)
  const current = await download(client, image, image.thumbnail_path)
  if (current.error || !current.data) fail('Current thumbnail missing or inaccessible; retained for review')
  let currentSize: Size | undefined
  try { currentSize = await codec.dimensions(current.data) } catch { /* Back up even a corrupt thumbnail before approved replacement. */ }
  const check: ModuleThumbnailCheck = {
    image: { ...image }, status: 'skipped', originalBytes: source.data.size, currentBytes: current.data.size, targetBytes: current.data.size,
    originalHash: await hash(source.data), currentHash: await hash(current.data), currentMime: current.data.type,
    sourceSize, currentSize, targetSize,
  }
  if (await webp(current.data, targetSize, codec)) return { check, previous: current.data }
  const target = await codec.encode(source.data, targetSize)
  if (!await webp(target, targetSize, codec) || target.size > 10485760) fail('Generated WebP failed validation; retained')
  check.status = 'replace'; check.targetBytes = target.size; check.targetHash = await hash(target)
  return { check, previous: current.data, target }
}
function batch(ids: string[]) {
  if (!ids.length || ids.length > 25 || new Set(ids).size !== ids.length) fail('Select 1–25 distinct image IDs per batch')
}
// Explicitly invoked only: no runtime/client initialization, writes, UI or logging on import.
export async function planModuleThumbnails(client: SupabaseClient, options: { ids?: string[]; limit?: number } = {}, codec = browserThumbnailCodec): Promise<ModuleThumbnailPlan> {
  await admin(client)
  const images: ImageRef[] = []
  let count: number | null = null
  for (let offset = 0; ; offset += 100) {
    const page = await client.from('module_images').select(columns, { count: 'exact' }).order('id').range(offset, offset + 99)
    if (page.error || !page.data || page.count === null) fail('Module inventory unavailable; no writes attempted')
    if (count !== null && count !== page.count) fail('Inventory changed; pause Module edits and rerun')
    count = page.count
    images.push(...page.data as ImageRef[])
    if (page.data.length < 100) break
    if (images.length >= 10000) fail('Inventory exceeds maintenance bound; review before continuing')
  }
  if (images.length !== count || new Set(images.map(image => image.id)).size !== images.length) fail('Inventory inconsistent; rerun after pausing edits')
  const limit = options.limit ?? 5
  if (!Number.isInteger(limit) || limit < 1 || limit > 25) fail('Batch limit must be 1–25')
  const ids = options.ids ?? images.slice(0, limit).map(image => image.id)
  if (ids.length) batch(ids)
  if (ids.some(id => !images.some(image => image.id === id))) fail('Requested image is not in authorized inventory')
  const results: ModuleThumbnailCheck[] = []
  for (const image of images.filter(image => ids.includes(image.id))) {
    try { results.push((await inspect(client, image, codec)).check) }
    catch (error) { results.push({ image, status: error instanceof MaintenanceError ? 'skipped' : 'failed', reason: error instanceof MaintenanceError ? error.message : 'Inspection failed; retained without changes' }) }
  }
  return { totalDiscovered: images.length, pendingIds: images.filter(image => !ids.includes(image.id)).map(image => image.id), results }
}
export interface ModuleThumbnailApplyResult { id: string; status: 'replaced' | 'skipped' | 'failed' | 'unconfirmed' | 'not-attempted'; reason?: string }
export async function applyModuleThumbnailPlan(client: SupabaseClient, plan: ModuleThumbnailPlan, ids: string[], backup: SaveModuleThumbnailBackup, codec = browserThumbnailCodec): Promise<ModuleThumbnailApplyResult[]> {
  batch(ids)
  if (typeof backup !== 'function') fail('Verified durable backup is required')
  const checks = ids.map(id => {
    const matches = plan.results.filter(check => check.image.id === id)
    if (matches.length !== 1 || matches[0].status !== 'replace') return fail('Apply requires explicitly selected replacement candidates from a dry run')
    return matches[0]
  })
  await admin(client)
  const results: ModuleThumbnailApplyResult[] = []
  let uncertain = false, stopped = false
  for (const approved of checks) {
    const id = approved.image.id
    if (stopped) { results.push({ id, status: 'not-attempted', reason: 'Batch stopped after failed or unconfirmed operation' }); continue }
    try {
      await admin(client)
      const row = await client.from('module_images').select(columns).eq('id', id).single()
      if (row.error || !row.data) fail('Image reference unavailable; no write attempted')
      const image = { ...row.data } as ImageRef
      if (!sameRef(image, approved.image)) fail('Image reference changed; new dry run required')
      const fresh = await inspect(client, image, codec)
      if (fresh.check.originalHash !== approved.originalHash) fail('Original changed; new dry run required')
      if (fresh.check.status === 'skipped') {
        if (fresh.check.currentHash !== approved.targetHash) fail('Unexpected thumbnail bytes; no write attempted')
        results.push({ id, status: 'skipped' }); continue
      }
      if (fresh.check.currentHash !== approved.currentHash || fresh.check.targetHash !== approved.targetHash || !fresh.target) fail('Thumbnail or encoder changed; new dry run required')
      const saved = await backup({ check: fresh.check, previous: fresh.previous })
      if (await hash(saved) !== fresh.check.currentHash) fail('Backup readback mismatch; no write attempted')
      // A maintenance pause is mandatory: Storage has no atomic compare-and-swap.
      const storage = client.storage.from(image.storage_bucket)
      const before = await client.from('module_images').select(columns).eq('id', id).single()
      if (before.error || !before.data || !sameRef(before.data as ImageRef, image)) fail('Image reference changed during backup; no write attempted')
      const last = await download(client, image, image.thumbnail_path!)
      if (last.error || !last.data || await hash(last.data) !== fresh.check.currentHash) fail('Thumbnail changed during backup; no write attempted')
      uncertain = true
      const write = await storage.update(image.thumbnail_path!, fresh.target, { contentType: 'image/webp', cacheControl: '0', upsert: false })
      if (write.error || write.data?.path !== image.thumbnail_path) fail('Write unconfirmed; stop and explicitly inspect before retry or recovery')
      let confirmed = false
      // At most two GETs, never a second UPDATE. Only the known old hash permits
      // another read; unknown bytes, refusal, timeout or decode failure stop now.
      for (let attempt = 0; attempt < 2; attempt++) {
        const readback = await download(client, image, image.thumbnail_path!)
        if (readback.error || !readback.data) fail('Readback unavailable; stop and explicitly inspect read-only')
        const checksum = await hash(readback.data)
        if (checksum === fresh.check.targetHash) {
          if (!await webp(readback.data, fresh.check.targetSize!, codec)) fail('Readback WebP validation failed; stop')
          confirmed = true; break
        }
        if (checksum !== fresh.check.currentHash) fail('Unexpected readback bytes; stop without retry or rollback')
      }
      if (!confirmed) fail('Readback still shows old bytes after two fresh reads; stop and inspect read-only')
      const after = await client.from('module_images').select(columns).eq('id', id).single()
      if (after.error || !after.data || !sameRef(after.data as ImageRef, image)) fail('Post-write reference check unconfirmed; stop')
      const source = await download(client, image, image.storage_path)
      if (source.error || !source.data || await hash(source.data) !== fresh.check.originalHash) fail('Post-write original check unconfirmed; stop')
      uncertain = false
      results.push({ id, status: 'replaced' })
    } catch (error) {
      stopped = true
      results.push({ id, status: uncertain ? 'unconfirmed' : 'failed', reason: error instanceof MaintenanceError ? error.message : 'Operation failed; inspect before explicit retry' })
    }
  }
  return results
}
