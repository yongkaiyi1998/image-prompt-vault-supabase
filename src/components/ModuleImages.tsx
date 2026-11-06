import { ModuleVisualImage } from './ModuleVisualImage'
import type { ModuleSnapshot } from '../lib/moduleMotion'
import { Images, LoaderCircle, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { ModuleImage } from '../lib/moduleModel'
import { PublicModuleError } from '../lib/publicModuleApi'
import { publicModules } from '../lib/publicModules'
import { useModuleImageRefresh } from '../lib/useModuleImageRefresh'

function ReferenceImage({ image, thumbnail, recover }: { image: ModuleImage; thumbnail: boolean; recover: () => void }) {
  const url = thumbnail ? image.thumbnail_url || image.url : image.url
  const [state, setState] = useState({ url, status: 'loading' })
  // A new signature does not clear a failure until this image actually loads.
  const status = state.status === 'failed' || state.url === url ? state.status : 'loading'
  return <div className={`relative overflow-hidden bg-stone-100 ${thumbnail ? 'aspect-square' : status === 'loaded' ? 'rounded-[2rem]' : 'min-h-48 rounded-[2rem]'}`}>
    <img src={url} alt={image.alt_text || '模組參考圖片'} loading="lazy" decoding="async" onLoad={() => setState({ url, status: 'loaded' })} onError={() => { setState({ url, status: 'failed' }); recover() }} className={`${thumbnail || status !== 'loaded' ? 'absolute inset-0 h-full w-full object-contain' : 'max-h-[65dvh] w-full object-contain'} ${status === 'loaded' ? '' : 'opacity-0'}`} />
    {status === 'loading' && <div role="status" className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-2 text-xs text-stone-500"><LoaderCircle size={20} aria-hidden="true" className="animate-spin" /><span>圖片載入中…</span></div>}
    {status === 'failed' && <>
      <p role="status" className="pointer-events-none absolute inset-0 grid place-content-center px-2 text-center text-xs text-stone-600">圖片暫時無法載入</p>
      <button type="button" aria-label="重試圖片" title="重試圖片" className="absolute bottom-3 right-3 z-10 grid size-11 place-items-center rounded-full border bg-white text-jade shadow-sm" onClick={event => { if (thumbnail) event.currentTarget.closest('article')?.querySelector<HTMLButtonElement>('button[aria-label^="預覽 "]')?.focus({ preventScroll: true }); recover() }}><RotateCcw size={18} aria-hidden="true" /></button>
    </>}
  </div>
}

// Each image keeps its own failure state; refreshing URLs alone does not prove recovery.
export function ModuleImages({ id, images, thumbnail = false, onRecover, onUnavailable, presentation, snapshot }: { id: string; images: ModuleImage[]; thumbnail?: boolean; onRecover?: () => void; onUnavailable?: () => void; presentation?: "card" | "preview"; snapshot?: ModuleSnapshot }) {
  const [renewed, setRenewed] = useState<{ source: ModuleImage[]; images: ModuleImage[] } | null>(null)
  const [refreshError, setRefreshError] = useState<{ source: ModuleImage[]; message: string } | null>(null)
  const current = useRef<{ id: string; images: ModuleImage[] } | null>(null)
  useEffect(() => {
    current.current = { id, images }
    return () => { current.current = null }
  }, [id, images])
  const shown = renewed?.source === images ? renewed.images : images
  const refresh = async () => {
    const source = current.current
    try {
      const { data } = await publicModules.images(id)
      if (!source || current.current !== source) return
      setRenewed({ source: images, images: data.module_images })
      setRefreshError(null)
    } catch (error) {
      if (!source || current.current !== source) return
      if (error instanceof PublicModuleError && error.status === 404) onUnavailable?.()
      throw error
    }
  }
  const localRecover = useModuleImageRefresh(refresh, message => {
    if (current.current) setRefreshError({ source: images, message })
  }, !onRecover && !thumbnail && images.length > 0)
  const recover = onRecover ?? localRecover
  const [activeImage, setActiveImage] = useState<string | undefined>(snapshot?.imageId)
  const active = shown.find(image => image.id === activeImage) ?? shown[0]
  const visible = presentation === "preview" ? (active ? [active] : []) : thumbnail ? shown.slice(0, 1) : shown
  if (!visible.length) return <div className={`grid aspect-[4/3] place-items-center bg-stone-200 text-stone-400 ${thumbnail ? '' : 'rounded-[2rem]'}`}><Images size={36} strokeWidth={1.25} aria-hidden="true" /><span className="sr-only">無參考圖片</span></div>
  return <div className={presentation === 'preview' ? 'module-preview-image-list' : thumbnail ? '' : 'grid gap-4'}>
    {visible.map(image => presentation ? <ModuleVisualImage key={id + "/" + image.id} image={image} preview={presentation === "preview"} recover={recover} snapshot={snapshot} /> : <ReferenceImage key={id + '/' + image.id} image={image} thumbnail={thumbnail} recover={recover} />)}
    {presentation === "preview" && shown.length > 1 && <div className="module-reference-choices" role="group" aria-label="選擇參考圖片">{shown.map((image, index) => <button key={image.id} type="button" aria-label={"參考圖片 " + (index + 1)} aria-pressed={image.id === active?.id} onClick={() => setActiveImage(image.id)}>{image.thumbnail_url || image.url ? <img src={image.thumbnail_url || image.url} alt="" loading="lazy" decoding="async" /> : index + 1}</button>)}</div>}
    {refreshError?.source === images && <div role="status" className="p-2 text-xs text-vermilion">{refreshError.message} {!thumbnail && <button className="min-h-11 underline" onClick={recover}>重試圖片</button>}</div>}
  </div>
}
