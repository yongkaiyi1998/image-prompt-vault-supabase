export const THUMBNAIL_PREFIX = '__gallery_thumbnails_v1_960_q80/'
export const THUMBNAIL_EDGE = 960
export const THUMBNAIL_QUALITY = 0.8
export function galleryThumbnailPath(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) throw new Error('Invalid image ID')
  return THUMBNAIL_PREFIX + id.toLowerCase() + '.webp'
}
export function thumbnailSize(width: number, height: number) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) throw new Error('Invalid image dimensions')
  const scale = Math.min(1, THUMBNAIL_EDGE / Math.max(width, height))
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}