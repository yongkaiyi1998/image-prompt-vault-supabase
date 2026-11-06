import { useLayoutEffect, useEffect, useRef, useState, type PointerEvent } from 'react'

// Handle-only pointer sorting; commit through the existing adjacent-move action.
// The document keeps its normal scroll and DOM order until a drop is committed.
export function useBuilderReorder(ids: string[], move: (id: string, direction: number) => void) {
  const list = useRef<HTMLOListElement>(null)
  const latest = useRef({ ids, move }); latest.current = { ids, move }
  const previous = useRef(new Map<string, DOMRect>())
  const animations = useRef<Animation[]>([])
  const followFocus = useRef<HTMLElement | null>(null), followScroll = useRef(false)
  const cancel = useRef<() => void>(() => {})
  const [drag, setDrag] = useState<{ id: string; target: number; line: number } | null>(null)
  const [announcement, setAnnouncement] = useState('')
  const order = ids.join(',')
  const cards = () => Array.from(list.current?.querySelectorAll<HTMLElement>('[data-builder-id]') ?? [])
  const capture = () => { previous.current = new Map(cards().map(node => [node.dataset.builderId!, node.getBoundingClientRect()])) }
  const moveTo = (id: string, target: number, captured = false) => {
    const source = latest.current.ids.indexOf(id)
    if (source < 0 || target < 0 || target >= latest.current.ids.length || target === source) return
    if (!captured) { capture(); followScroll.current = true; followFocus.current = document.activeElement instanceof HTMLElement && list.current?.contains(document.activeElement) ? document.activeElement : null }
    for (let n = 0; n < Math.abs(target - source); n++) latest.current.move(id, Math.sign(target - source))
    setAnnouncement('已移至第 ' + (target + 1) + ' 個位置')
  }
  useLayoutEffect(() => {
    animations.current.forEach(animation => animation.cancel()); animations.current = []
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const positions = cards().map(node => ({ node, before: previous.current.get(node.dataset.builderId!), after: node.getBoundingClientRect() }))
      for (const { node, before, after } of positions) {
        if (!before || Math.abs(before.top - after.top) < 1) continue
        animations.current.push(node.animate([{ transform: 'translateY(' + (before.top - after.top) + 'px)' }, { transform: 'none' }], { duration: 180, easing: 'cubic-bezier(.2,.7,.2,1)' }))
      }
    }
    previous.current.clear()
    if (followFocus.current?.isConnected) { followFocus.current.focus({ preventScroll: true }); if (followScroll.current) followFocus.current.scrollIntoView({ block: 'nearest' }) }
    followFocus.current = null
    return () => { animations.current.forEach(animation => animation.cancel()) }
  }, [order])
  useEffect(() => () => cancel.current(), [order])
  const start = (id: string, event: PointerEvent<HTMLButtonElement>) => {
    if (!event.isPrimary || event.button !== 0) return
    cancel.current()
    const node = event.currentTarget.closest<HTMLElement>('[data-builder-id]')
    if (!node || !list.current) return
    const pointer = event.pointerId, handle = event.currentTarget
    const startY = event.clientY, grabOffset = event.clientY - node.getBoundingClientRect().top
    let documentTop = node.getBoundingClientRect().top + scrollY
    let y = startY, active = false, target = latest.current.ids.indexOf(id), raf = 0
    handle.setPointerCapture(pointer)
    const update = () => {
      if (!active || !list.current) return
      const other = cards().filter(card => card !== node).map(card => ({ card, rect: card.getBoundingClientRect() }))
      target = other.filter(({ rect }) => y > rect.top + rect.height / 2).length
      const anchor = other[target]?.rect ?? other[other.length - 1]?.rect
      const line = anchor ? (other[target] ? anchor.top - 7 : anchor.bottom + 7) - list.current.getBoundingClientRect().top : 0
      node.style.transform = 'translate3d(0,' + (y - grabOffset - documentTop + scrollY) + 'px,0)'
      setDrag(current => current?.target === target && current.line === line ? current : { id, target, line })
    }
    const tick = () => {
      const top = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--site-header-height')) + 70
      const bottom = innerHeight - 110
      const speed = y < top ? -Math.min(14, (top - y) / 5) : y > bottom ? Math.min(14, (y - bottom) / 5) : 0
      if (speed) window.scrollBy(0, speed)
      update(); raf = requestAnimationFrame(tick)
    }
    const motion = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointer) return
      y = e.clientY
      if (!active && Math.abs(y - startY) >= 6) {
        animations.current.forEach(animation => animation.cancel())
        documentTop = node.getBoundingClientRect().top + scrollY
        active = true; document.documentElement.classList.add('builder-dragging')
        setAnnouncement('正在移動模組，放開以確認排序。'); raf = requestAnimationFrame(tick)
      }
      if (active) { e.preventDefault(); update() }
    }
    const cleanup = () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', motion); window.removeEventListener('pointerup', drop)
      window.removeEventListener('pointercancel', abort); window.removeEventListener('blur', abort)
      window.removeEventListener('keydown', escape)
      if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer)
      document.documentElement.classList.remove('builder-dragging')
      node.style.removeProperty('transform'); setDrag(null); cancel.current = () => {}
    }
    const drop = (e: globalThis.PointerEvent) => {
      if (e.pointerId !== pointer) return
      if (active) { update(); capture(); followFocus.current = handle; followScroll.current = false }
      cleanup()
      if (active) moveTo(id, target, true)
    }
    const abort = () => { cleanup(); if (active) setAnnouncement('已取消移動') }
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); abort() } else if (e.key === 'Tab') abort() }
    cancel.current = abort
    window.addEventListener('pointermove', motion, { passive: false }); window.addEventListener('pointerup', drop)
    window.addEventListener('pointercancel', abort); window.addEventListener('blur', abort); window.addEventListener('keydown', escape)
  }
  return { list, drag, start, moveTo, announcement }
}
