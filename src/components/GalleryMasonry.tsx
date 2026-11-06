import { useLayoutEffect, useRef, type ReactNode } from 'react'

// One DOM list, placed in source order. Appending never repacks an unchanged
// prefix. Resize/image changes are measured together before writing positions.
export function GalleryMasonry({ children, label = "提示詞圖庫", className = "" }: { children: ReactNode; label?: string; className?: string }) {
  const list = useRef<HTMLUListElement>(null)
  const placed = useRef(new Set<Element>())
  useLayoutEffect(() => {
    const node = list.current!
    let frame = 0
    const layout = () => {
      const items = Array.from(node.children) as HTMLElement[]
      const styles = getComputedStyle(node)
      const columns = Number(styles.getPropertyValue('--gallery-columns')) || 1
      const gap = parseFloat(styles.columnGap) || 28
      const heights = items.map(item => item.firstElementChild!.getBoundingClientRect().height)
      const header = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0
      const visible = items.filter(item => {
        const rect = item.getBoundingClientRect()
        return placed.current.has(item) && rect.bottom > header && rect.top < innerHeight
      })
      const focused = document.activeElement?.closest('li') as HTMLElement | null
      const anchor = visible.find(item => item === focused) ?? visible.sort((a, b) => Math.abs(a.getBoundingClientRect().top - header) - Math.abs(b.getBoundingClientRect().top - header))[0]
      const before = anchor?.getBoundingClientRect().top
      const lanes = Array<number>(columns).fill(0)
      node.style.gridAutoRows = '4px'
      node.style.rowGap = '0px'
      items.forEach((item, index) => {
        const column = lanes.indexOf(Math.min(...lanes))
        const span = Math.ceil(heights[index] / 4)
        item.style.gridColumn = String(column + 1)
        item.style.gridRow = `${lanes[column] + 1} / span ${span}`
        lanes[column] += span + Math.ceil(gap / 4)
      })
      placed.current = new Set(items)
      if (anchor && before !== undefined) {
        const delta = anchor.getBoundingClientRect().top - before
        if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'instant' })
      }
    }
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(layout) }
    layout()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule)
    observer?.observe(node)
    Array.from(node.children).forEach(item => observer?.observe(item.firstElementChild!))
    window.addEventListener('resize', schedule)
    node.addEventListener('load', schedule, true)
    return () => {
      cancelAnimationFrame(frame)
      observer?.disconnect()
      window.removeEventListener('resize', schedule)
      node.removeEventListener('load', schedule, true)
    }
  }, [children])
  return <ul ref={list} aria-label={label} className={className + " grid grid-cols-1 items-start gap-7 [--gallery-columns:1] [overflow-anchor:none] sm:grid-cols-2 sm:[--gallery-columns:2] lg:grid-cols-3 lg:[--gallery-columns:3] 2xl:grid-cols-4 2xl:[--gallery-columns:4]"}>{children}</ul>
}