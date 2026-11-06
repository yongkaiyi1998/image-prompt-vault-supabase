import { containRect, type GallerySnapshot, type Rect } from './galleryMotion'
export type ModuleSnapshot = GallerySnapshot & { origin: Rect }
export function captureModuleImage(id: string): ModuleSnapshot | undefined {
  const source = document.querySelector<HTMLImageElement>('[data-module-id="' + CSS.escape(id) + '"] img')
  if (!source?.complete || !source.naturalWidth || !source.naturalHeight) return
  const imageId = source.closest<HTMLElement>('[data-image-id]')?.dataset.imageId
  if (!imageId) return
  try {
    const canvas = document.createElement('canvas'), scale = Math.min(1, 960 / Math.max(source.naturalWidth, source.naturalHeight))
    canvas.width = Math.round(source.naturalWidth * scale); canvas.height = Math.round(source.naturalHeight * scale)
    const context = canvas.getContext('2d'); if (!context) return
    context.drawImage(source, 0, 0, canvas.width, canvas.height)
    return { canvas, source, imageId, ratio: source.naturalWidth / source.naturalHeight, origin: containRect(source.getBoundingClientRect(), source.naturalWidth / source.naturalHeight) }
  } catch { return }
}
// Only decoded, already authorized pixels; no URL persistence or canvas readback.
export function moveModuleImage(snapshot: ModuleSnapshot, target: HTMLElement, host: HTMLElement, reverse = false) {
  const origin = reverse ? containRect(snapshot.source.getBoundingClientRect(), snapshot.ratio) : snapshot.origin, bounds = containRect(target.getBoundingClientRect(), snapshot.ratio)
  if (!snapshot.source.isConnected || origin.width <= 0 || origin.height <= 0 || origin.top + origin.height <= 0 || origin.top >= innerHeight || bounds.width <= 0 || bounds.height <= 0 || matchMedia('(prefers-reduced-motion: reduce)').matches || !host.animate) return
  const canvas = snapshot.canvas.cloneNode() as HTMLCanvasElement
  canvas.getContext('2d')?.drawImage(snapshot.canvas, 0, 0)
  host.replaceChildren(canvas)
  Object.assign(host.style, { left: bounds.left+'px', top: bounds.top+'px', width: bounds.width+'px', height: bounds.height+'px' })
  const transform = 'translate('+(origin.left-bounds.left)+'px,'+(origin.top-bounds.top)+'px) scale('+origin.width/bounds.width+','+origin.height/bounds.height+')'
  return host.animate(reverse ? [{transform:'none'},{transform}] : [{transform},{transform:'none'}], {duration:reverse?220:320,easing:'cubic-bezier(.2,.7,.2,1)',fill:'both'})
}
