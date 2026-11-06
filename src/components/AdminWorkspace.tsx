import { Expand, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { GalleryDetailImage } from './GalleryDetailImage'
import { ModuleImages } from './ModuleImages'
import type { PromptImage } from '../types'
import type { ModuleImage } from '../lib/moduleModel'

export function AdminSections({ sections }: { sections: { id: string; label: string }[] }) {
  const [active, setActive] = useState(sections[0]?.id)
  const nav = useRef<HTMLElement>(null), locked = useRef<{ id: string; top: number }>()
  const ids = sections.map(section => section.id).join('|')
  useEffect(() => {
    let frame = 0
    const sync = () => {
      frame = 0
      if (locked.current) {
        setActive(locked.current.id)
        if (Math.abs(scrollY - locked.current.top) < 2) locked.current = undefined
        return
      }
      const offset = (document.querySelector('header.site-header')?.getBoundingClientRect().bottom ?? 0) + (innerWidth < 1024 ? nav.current?.offsetHeight ?? 0 : 0) + 16
      const nodes = ids.split('|').map(id => document.getElementById(id)).filter((node): node is HTMLElement => Boolean(node))
      const current = scrollY > 0 && document.documentElement.scrollHeight - innerHeight - scrollY < 3
        ? nodes[nodes.length - 1]
        : [...nodes].reverse().find(node => node.getBoundingClientRect().top <= offset + 2) ?? nodes[0]
      if (current) setActive(current.id)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(sync) }
    const interrupt = () => { locked.current = undefined; schedule() }
    const key = (event: KeyboardEvent) => { if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) interrupt() }
    const settled = () => { locked.current = undefined }
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('scrollend', settled)
    window.addEventListener('resize', interrupt)
    window.addEventListener('wheel', interrupt, { passive: true })
    window.addEventListener('touchstart', interrupt, { passive: true })
    window.addEventListener('pointerdown', interrupt)
    window.addEventListener('keydown', key)
    schedule()
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule); window.removeEventListener('scrollend', settled)
      window.removeEventListener('resize', interrupt); window.removeEventListener('wheel', interrupt)
      window.removeEventListener('touchstart', interrupt); window.removeEventListener('pointerdown', interrupt); window.removeEventListener('keydown', key)
    }
  }, [ids])
  useEffect(() => {
    const item = nav.current?.querySelector<HTMLElement>('[aria-current]')
    if (item && nav.current && innerWidth < 1024) {
      const left = item.offsetLeft, right = left + item.offsetWidth
      if (left < nav.current.scrollLeft) nav.current.scrollLeft = left
      else if (right > nav.current.scrollLeft + nav.current.clientWidth) nav.current.scrollLeft = right - nav.current.clientWidth
    }
  }, [active])
  const choose = (id: string) => {
    const node = document.getElementById(id)
    if (!node) return
    const offset = (document.querySelector('header.site-header')?.getBoundingClientRect().bottom ?? 0) + (innerWidth < 1024 ? nav.current?.offsetHeight ?? 0 : 0) + 16
    const top = Math.max(0, Math.min(scrollY + node.getBoundingClientRect().top - offset, document.documentElement.scrollHeight - innerHeight))
    locked.current = { id, top }; setActive(id); node.focus({ preventScroll: true })
    window.scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
  return <nav ref={nav} className="admin-sections" aria-label="編輯區段"><span>本頁內容</span>{sections.map(section => <button key={section.id} type="button" aria-current={active === section.id ? 'location' : undefined} onClick={() => choose(section.id)}>{section.label}</button>)}</nav>
}

function thumbnailUrl(src?: string) {
  if (!src || !/^\/api\/(admin\/)?gallery\/images\//.test(src)) return src
  const url = new URL(src, window.location.origin)
  url.searchParams.set('variant', 'thumbnail')
  return url.pathname + url.search
}
export function AdminPromptThumbnail({ image, alt }: { image: PromptImage; alt: string }) {
  return <GalleryDetailImage id={image.id} src={thumbnailUrl(image.public_url) ?? ''} alt={alt} />
}

// Reuse the existing authorized image, decode and explicit-retry mechanisms.
// Admin Module images always delegate renewal to the parent's Admin callback.
export function AdminImagePreview({ src, fullSrc = src, alt, onError, moduleImage, moduleId }: { src?: string; fullSrc?: string; alt: string; onError?: () => void; moduleImage?: ModuleImage; moduleId?: string }) {
  const [open, setOpen] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const node = dialog.current!, anchor = trigger.current!, overflow = document.body.style.overflow
    node.showModal(); document.body.style.overflow = 'hidden'
    return () => { node.close(); document.body.style.overflow = overflow; if (anchor.isConnected) anchor.focus({ preventScroll: true }) }
  }, [open])
  const module = moduleImage && moduleId && onError
  return <><div className="admin-image-media">
    {module ? <ModuleImages id={moduleId} images={[moduleImage]} thumbnail presentation="card" onRecover={onError} /> : <GalleryDetailImage id={src ?? alt} src={thumbnailUrl(src) ?? ''} alt={alt} />}
    <button ref={trigger} type="button" className="admin-image-open" aria-label={'放大圖片：' + alt} aria-haspopup="dialog" onClick={() => setOpen(true)}><Expand size={16} aria-hidden="true" /></button>
  </div>{open && <dialog ref={dialog} className="admin-image-viewer" aria-label="圖片預覽" onCancel={event => { event.preventDefault(); setOpen(false) }} onClick={event => { if (event.target === event.currentTarget) setOpen(false) }}><div className="admin-image-viewer-heading"><span>圖片預覽</span><button type="button" autoFocus aria-label="關閉圖片預覽" onClick={() => setOpen(false)}><X size={22} aria-hidden="true" /></button></div><div className="admin-image-viewer-content">{module ? <ModuleImages id={moduleId} images={[moduleImage]} presentation="preview" onRecover={onError} /> : <GalleryDetailImage id={fullSrc ?? alt} src={fullSrc ?? ''} alt={alt} />}</div></dialog>}</>
}
