import { useCallback, useLayoutEffect, useRef, useState, useMemo, useEffect } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, X } from 'lucide-react'
import { useGalleryPresentation } from '../contexts/galleryPresentation'
import { useParams } from 'react-router-dom'
import { playDetailSound } from '../lib/detailSound'
import { captureGalleryImage, containRect, type GallerySnapshot } from '../lib/galleryMotion'
import { PromptDetailPage } from '../pages/PromptDetailPage'

export function GalleryDetailDialog({ open, mobile, contextual = true, snapshot: initial, onClose, onExited }: { open: boolean; mobile: boolean; contextual?: boolean; snapshot?: GallerySnapshot; onClose: () => void; onExited: () => void }) {
  const { id = '' } = useParams()
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) playDetailSound('close')
    wasOpen.current = open
  }, [open])
  const snapshot = useMemo(() => contextual ? initial ?? captureGalleryImage(id) : undefined, [initial, id, contextual])
  const { sequence: feed, browse } = useGalleryPresentation()
  const sequence = contextual ? feed : undefined
  const index = sequence?.ids.indexOf(id) ?? -1
  const [pendingNext, setPendingNext] = useState<string>()
  const [selected, setSelected] = useState<{ prompt: string; image?: string }>({ prompt: id, image: snapshot?.imageId })
  const selectedImage = selected.prompt === id ? selected.image : snapshot?.imageId
  const [decoded, setDecoded] = useState<string>()
  const [denied, setDenied] = useState<string>()
  const permitted = denied !== id
  const preview = permitted && snapshot?.imageId === selectedImage ? snapshot : undefined
  useEffect(() => {
    if (pendingNext !== id || !sequence) return
    const next = sequence.ids[index + 1]
    if (next) { setPendingNext(undefined); browse(next) }
    else if (!sequence.hasMore && !sequence.loading) setPendingNext(undefined)
    else if (!sequence.loading && !sequence.error) sequence.loadMore()
  }, [pendingNext, id, sequence, index, browse])
  const move = (direction: number) => {
    if (!open || !sequence || index < 0) return
    setPendingNext(undefined)
    const next = sequence.ids[index + direction]
    if (next) browse(next)
    else if (direction > 0 && sequence.hasMore && !sequence.loading) {
      setPendingNext(id); sequence.loadMore()
    }
  }
  const dialog = useRef<HTMLDialogElement>(null), layer = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const [arrived, setArrived] = useState(false)
  const closingRequested = useRef(false)
  useLayoutEffect(() => { if (open) closingRequested.current = false }, [open])
  const requestClose = () => { if (!open || closingRequested.current) return; closingRequested.current = true; setPendingNext(undefined); onClose() }
  const exit = useRef(onExited)
  exit.current = onExited
  const originalReady = useCallback((image: string) => setDecoded(image), [])
  const imageChanged = useCallback((image?: string) => { setSelected({ prompt: id, image }); setDecoded(undefined) }, [id])
  useLayoutEffect(() => setDecoded(undefined), [id])
  useEffect(() => { if (!open) setPendingNext(undefined) }, [open])
  const unavailable = useCallback(() => setDenied(id), [id])
  useLayoutEffect(() => {
    const node = dialog.current, viewport = window.visualViewport
    if (!mobile || !node || !viewport) return
    const placeClose = () => {
      node.style.setProperty('--detail-viewport-bottom', Math.max(0, innerHeight - viewport.offsetTop - viewport.height) + 'px')
      node.style.setProperty('--detail-close-center', viewport.offsetLeft + viewport.width / 2 + 'px')
    }
    placeClose()
    viewport.addEventListener('resize', placeClose)
    viewport.addEventListener('scroll', placeClose)
    return () => {
      viewport.removeEventListener('resize', placeClose); viewport.removeEventListener('scroll', placeClose)
      node.style.removeProperty('--detail-viewport-bottom'); node.style.removeProperty('--detail-close-center')
    }
  }, [mobile])
  useLayoutEffect(() => {
    const node = dialog.current!
    const previous = document.activeElement as HTMLElement | null
    node.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      node.close(); document.body.style.overflow = overflow
      if (previous?.isConnected) previous.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    if (mobile) dialog.current?.querySelector<HTMLButtonElement>('.detail-mobile-close')?.focus({ preventScroll: true })
  }, [mobile])
  useLayoutEffect(() => {
    const node = dialog.current!, host = layer.current
    if (open) delete node.dataset.reversing
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
    let animation: Animation | undefined, timer: ReturnType<typeof setTimeout> | undefined, disposed = false, completed = false
    const finish = () => { if (!disposed && !completed) { completed = true; exit.current() } }
    if (preview && host && stage) {
      host.replaceChildren(preview.canvas)
      const place = () => {
        const bounds = containRect(stage.getBoundingClientRect(), preview.ratio)
        Object.assign(host.style, { left: bounds.left + 'px', top: bounds.top + 'px', width: bounds.width + 'px', height: bounds.height + 'px' })
        return bounds
      }
      const target = place(), origin = preview.source.getBoundingClientRect()
      const visible = preview.source.isConnected && preview.source.getAttribute('src')?.includes('/api/gallery/images/' + preview.imageId) && origin.width > 0 && origin.height > 0 && origin.bottom > 0 && origin.top < innerHeight && origin.right > 0 && origin.left < innerWidth
      const transform = target.width > 0 && target.height > 0 ? 'translate(' + (origin.left - target.left) + 'px,' + (origin.top - target.top) + 'px) scale(' + origin.width / target.width + ',' + origin.height / target.height + ')' : 'none'
      const expand = (from: string, duration: number) => {
        animation = host.animate([{ transform: from }, { transform: 'none' }], { duration, easing: 'cubic-bezier(.2,.7,.2,1)' })
        const current = animation
        const arrive = () => { if (!disposed && animation === current) setArrived(true) }
        void current.finished.then(arrive, arrive)
        clearTimeout(timer); timer = setTimeout(arrive, duration + 80)
      }
      if (open) {
        setArrived(false)
        if (!reduced && visible && typeof host.animate === 'function') expand(transform, 320)
        else setArrived(true)
      } else if (!reduced && visible && typeof host.animate === 'function') {
        node.dataset.reversing = 'true'
        animation = host.animate([{ transform: 'none' }, { transform }], { duration: 220, easing: 'cubic-bezier(.4,0,.7,.3)', fill: 'forwards' })
      }
      let previousBounds = JSON.stringify(target)
      const resize = () => {
        const next = JSON.stringify(containRect(stage.getBoundingClientRect(), preview.ratio))
        if (next === previousBounds) return
        previousBounds = next
        const visual = host.getBoundingClientRect(), moving = animation?.playState === 'running'
        animation?.cancel()
        const bounds = place()
        if (open && moving && !reduced && bounds.width > 0 && bounds.height > 0) {
          expand('translate(' + (visual.left - bounds.left) + 'px,' + (visual.top - bounds.top) + 'px) scale(' + visual.width / bounds.width + ',' + visual.height / bounds.height + ')', 240)
        } else setArrived(true)
      }
      const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(resize)
      observer?.observe(stage)
      if (node.firstElementChild) observer?.observe(node.firstElementChild)
      node.addEventListener('scroll', resize)
      window.addEventListener('resize', resize)
      if (!open) {
        if (!animation) animation = node.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? 0 : 140 })
        if (animation) void animation.finished.then(finish, finish)
        timer = setTimeout(finish, reduced ? 0 : 300)
      }
      return () => { disposed = true; animation?.cancel(); clearTimeout(timer); window.removeEventListener('resize', resize); node.removeEventListener('scroll', resize); observer?.disconnect(); host.replaceChildren() }
    }
    if (!open) {
      animation = node.animate?.([{ opacity: 1 }, { opacity: 0 }], { duration: reduced ? 0 : 140 })
      if (animation) void animation.finished.then(finish, finish)
      timer = setTimeout(finish, reduced ? 0 : 220)
    }
    return () => { disposed = true; animation?.cancel(); clearTimeout(timer) }
  }, [open, preview, stage])
  const navigation = sequence && index >= 0 ? <nav className="detail-browse" aria-label="提示詞瀏覽">
    <button type="button" aria-label="上一則提示詞" disabled={index === 0} onClick={() => move(-1)}><ChevronLeft size={17} aria-hidden="true" /><span>上一則</span></button>
    <span className="detail-browse-count">{index + 1}<span> / {sequence.total}</span></span>
    <button type="button" aria-label="下一則提示詞" disabled={index === sequence.ids.length - 1 && (!sequence.hasMore || sequence.loading)} onClick={() => move(1)}><span>下一則</span>{pendingNext === id && sequence.loading ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <ChevronRight size={17} aria-hidden="true" />}</button>
    {pendingNext === id && <div className="detail-browse-status" role={sequence.error ? 'alert' : 'status'}>{sequence.error ? <><span>下一則載入失敗</span><button type="button" onClick={() => sequence.loadMore()}>重試下一則</button></> : sequence.loading ? '正在載入下一則…' : null}</div>}
  </nav> : undefined
  return <dialog ref={dialog} className="gallery-detail-dialog" aria-labelledby="detail-title" data-mobile={mobile || undefined} data-closing={!open || undefined} data-arrived={arrived || !preview} onCancel={event => { if (event.target !== event.currentTarget) return; event.preventDefault(); requestClose() }} onClick={event => { if (event.target === event.currentTarget && open) requestClose() }}>
    <PromptDetailPage modal mobile={mobile} navigation={navigation} onClose={requestClose} onStage={setStage} onOriginalReady={originalReady} onImageChange={imageChanged} onUnavailable={unavailable} previewImageId={preview?.imageId} onPrevious={open && index > 0 ? () => move(-1) : undefined} onNext={open && index >= 0 && (index < (sequence?.ids.length ?? 0) - 1 || sequence?.hasMore && !sequence.loading) ? () => move(1) : undefined} />
    {preview && <div ref={layer} aria-hidden="true" className="gallery-transition-image" style={{ opacity: open && arrived && decoded === selectedImage ? 0 : 1 }} />}
    {mobile && <button type="button" className="detail-mobile-close" aria-label="關閉詳情" onClick={requestClose}><X size={20} aria-hidden="true" /></button>}
  </dialog>
}
