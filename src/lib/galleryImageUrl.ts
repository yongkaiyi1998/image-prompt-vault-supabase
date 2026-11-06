// Keep thumbnail requests on the same authorized route, never on a Storage URL.
export function galleryThumbnailUrl(src?: string) {
  if (!src || !/^\/api\/(admin\/)?gallery\/images\/[^/?]+(?:\?|$)/.test(src)) return undefined
  const index = src.indexOf('?'), path = index < 0 ? src : src.slice(0, index)
  const params = new URLSearchParams(index < 0 ? '' : src.slice(index + 1))
  params.set('variant', 'thumbnail')
  return path + '?' + params
}
