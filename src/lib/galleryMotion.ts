export interface Rect { left: number; top: number; width: number; height: number }
export interface GallerySnapshot { canvas: HTMLCanvasElement; source: HTMLImageElement; imageId: string; ratio: number }
export function containRect(bounds: Rect, ratio: number): Rect {
  const width = Math.min(bounds.width, bounds.height * ratio)
  const height = width / ratio
  return { left: bounds.left + (bounds.width - width) / 2, top: bounds.top + (bounds.height - height) / 2, width, height }
}
// Capture already decoded public pixels only. Reusing an API URL would start a
// new no-store signed request. No readback/export, URL cache or persisted image.
export function captureGalleryImage(promptId: string): GallerySnapshot | undefined {
  const image = document.querySelector<HTMLImageElement>('[data-prompt-id="' + CSS.escape(promptId) + '"] img')
  const path = image?.getAttribute('src')?.match(/^\/api\/gallery\/images\/([0-9a-f-]{36})(?:\?|$)/i)
  if (!image || !path || !image.complete || !image.naturalWidth || !image.naturalHeight) return
  try {
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 960 / Math.max(image.naturalWidth, image.naturalHeight))
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return { canvas, source: image, imageId: path[1], ratio: image.naturalWidth / image.naturalHeight }
  } catch { return }
}
