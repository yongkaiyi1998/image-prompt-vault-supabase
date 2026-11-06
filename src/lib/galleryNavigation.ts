export interface GalleryReturn {
  search: string
  pages: number
  scrollY: number
  anchorId?: string
  anchorOffset?: number
}

// History contains navigation metadata only, never prompt text or image URLs.
export function readGalleryReturn(state: unknown): GalleryReturn | undefined {
  if (!state || typeof state !== 'object' || !('galleryReturn' in state)) return
  const value = state.galleryReturn
  if (!value || typeof value !== 'object') return
  if (!('search' in value) || typeof value.search !== 'string' ||
      !('pages' in value) || typeof value.pages !== 'number' || !Number.isSafeInteger(value.pages) || value.pages < 1 ||
      !('scrollY' in value) || typeof value.scrollY !== 'number' || !Number.isFinite(value.scrollY) || value.scrollY < 0) return
  const anchor = 'anchorId' in value && typeof value.anchorId === 'string' && /^[0-9a-f-]{36}$/i.test(value.anchorId) &&
    'anchorOffset' in value && typeof value.anchorOffset === 'number' && Number.isFinite(value.anchorOffset)
    ? { anchorId: value.anchorId, anchorOffset: value.anchorOffset } : {}
  return { search: value.search, pages: value.pages, scrollY: value.scrollY, ...anchor }
}
