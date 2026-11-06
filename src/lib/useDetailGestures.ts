import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type MouseEvent, type DragEvent } from 'react'

type Region = 'image' | 'toolbar'
type Intent = 'previous' | 'next' | 'dismiss'
export function detailGestureIntent(region: Region, x: number, y: number, elapsed: number): Intent | undefined {
  const distance = region === 'image' ? Math.abs(x) : y
  const cross = region === 'image' ? Math.abs(y) : Math.abs(x)
  if (distance < cross * 1.6 || elapsed <= 0) return
  const far = distance >= (region === 'image' ? 64 : 100)
  const fast = distance >= (region === 'image' ? 40 : 64) && elapsed < 500 && distance / elapsed >= .5
  if (!far && !fast) return
  return region === 'toolbar' ? 'dismiss' : x < 0 ? 'next' : 'previous'
}

interface Options { id: string; enabled: boolean; previous?: () => void; next?: () => void; dismiss?: () => void }
type Drag = { pointer: number; region: Region; x: number; y: number; time: number; mouseImage: boolean; axis?: 'x' | 'y' }
export function useDetailGestures(options: Options) {
  const latest = useRef(options), drag = useRef<Drag>(), suppressClick = useRef(0)
  const toolbar = useRef<HTMLDivElement>(null)
  const dismissible = Boolean(options.dismiss)
  latest.current = options
  useEffect(() => {
    drag.current = undefined
    const node = toolbar.current, scroller = node?.closest('.gallery-detail-dialog')
    if (!node || !scroller) return
    const sync = () => { node.dataset.atTop = String(options.enabled && dismissible && scroller.scrollTop <= 1) }
    sync(); scroller.addEventListener('scroll', sync, { passive: true })
    return () => scroller.removeEventListener('scroll', sync)
  }, [options.id, options.enabled, dismissible])
  const atTop = (node: HTMLElement) => (node.closest('.gallery-detail-dialog')?.scrollTop ?? 0) <= 1
  const rest = (node: HTMLElement) => { const dialog = node.closest('.gallery-detail-dialog'); if (dialog) dialog.scrollLeft = 0 }
  const blocked = (node: HTMLElement) => {
    const modals = document.querySelectorAll('dialog:modal'), modal = modals[modals.length - 1]
    return (window.visualViewport?.scale ?? 1) > 1.01 || Boolean(modal && modal !== node.closest('.gallery-detail-dialog'))
  }
  const handlers = (region: Region) => ({
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      suppressClick.current = 0
      const touch = event.pointerType === 'touch'
      const mouse = event.pointerType === 'mouse' && event.button === 0
      if ((!touch && !mouse) || !event.isPrimary) { drag.current = undefined; return }
      if (!latest.current.enabled || region === 'image' && touch && innerWidth >= 768 || blocked(event.currentTarget)) return
      if ((event.target as Element).closest('a,input,textarea,select,[contenteditable],button:not(.detail-image-open),.detail-thumbnails')) return
      if (region === 'image' && !mouse && (event.clientX < 24 || event.clientX > innerWidth - 24 || !event.currentTarget.matches('[data-preview-ready]') && !event.currentTarget.querySelector('.is-loaded'))) return
      if (region === 'toolbar' && (!latest.current.dismiss || !atTop(event.currentTarget))) return
      drag.current = { pointer: event.pointerId, region, x: event.clientX, y: event.clientY, time: event.timeStamp, mouseImage: region === 'image' && mouse }
      if (region === 'toolbar') {
        // Mouse has no implicit touch capture; retain the bounded handle drag.
        event.currentTarget.setPointerCapture(event.pointerId)
        if (mouse) event.preventDefault()
      }
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const current = drag.current
      if (!current || current.pointer !== event.pointerId) return
      if (blocked(event.currentTarget) || region === 'toolbar' && !atTop(event.currentTarget)) { drag.current = undefined; return }
      const x = Math.abs(event.clientX - current.x), y = Math.abs(event.clientY - current.y)
      if (!current.axis && Math.max(x, y) >= 14) {
        if (x >= y * 1.6) current.axis = 'x'
        else if (y >= x * 1.6) current.axis = 'y'
      }
      if (current.axis === (region === 'image' ? 'x' : 'y') || current.mouseImage && Math.max(x, y) >= 14) {
        if (event.cancelable) event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
      }
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      const current = drag.current
      drag.current = undefined
      rest(event.currentTarget)
      if (!current || current.pointer !== event.pointerId || !latest.current.enabled || blocked(event.currentTarget)) return
      const x = event.clientX - current.x, y = event.clientY - current.y
      if (Math.max(Math.abs(x), Math.abs(y)) >= 14) suppressClick.current = performance.now() + 500
      // Mouse image drags suppress native DnD/click only; Prompt swipes stay touch-only.
      if (current.mouseImage) return
      if (current.axis !== (region === 'image' ? 'x' : 'y') || region === 'toolbar' && !atTop(event.currentTarget)) return
      const intent = detailGestureIntent(region, x, y, event.timeStamp - current.time)
      if (!intent) return
      event.preventDefault()
      if (intent === 'previous') latest.current.previous?.()
      else if (intent === 'next') latest.current.next?.()
      else latest.current.dismiss?.()
    },
    onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => { if (drag.current) suppressClick.current = performance.now() + 500; drag.current = undefined; rest(event.currentTarget) },
    // Touch begins with implicit capture on the image/button. Moving capture to
    // the gesture frame must not cancel it when that child's loss bubbles up.
    onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => { if (event.target === event.currentTarget) { drag.current = undefined; rest(event.currentTarget) } },
    onDragStart: (event: DragEvent<HTMLDivElement>) => event.preventDefault(),
    onClickCapture: (event: MouseEvent<HTMLDivElement>) => {
      if (event.detail > 0 && performance.now() < suppressClick.current) { event.preventDefault(); event.stopPropagation() }
    },
  })
  return { image: handlers('image'), toolbar: { ...handlers('toolbar'), ref: toolbar } }
}
