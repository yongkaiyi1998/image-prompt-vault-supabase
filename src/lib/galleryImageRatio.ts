// Dimensions only, bounded to this page session. Never persist image URLs/content.
const ratios = new Map<string, number>()
export const galleryImageRatio = (id: string | undefined) => id ? ratios.get(id) : undefined
export function rememberGalleryImageRatio(id: string, width: number, height: number) {
  if (width <= 0 || height <= 0) return
  ratios.set(id, width / height)
  if (ratios.size > 500) ratios.delete(ratios.keys().next().value!)
}