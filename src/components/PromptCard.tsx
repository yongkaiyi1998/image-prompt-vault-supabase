import { Images, LoaderCircle, RotateCcw } from 'lucide-react'
import { useState, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import type { Prompt } from '../types'
import { galleryImageRatio, rememberGalleryImageRatio } from '../lib/galleryImageRatio'

interface Props {
  prompt: Prompt
  priority?: boolean
  onOpen?: (event: MouseEvent<HTMLAnchorElement>) => void
}
export function PromptCard({ prompt, priority = false, onOpen }: Props) {
  const original = prompt.images[0]?.public_url
  const cover = original?.startsWith('/api/gallery/images/') ? original + (original.includes('?') ? '&' : '?') + 'variant=thumbnail' : original
  const [image, setImage] = useState({ cover, attempt: 0, status: 'loading', originalFallback: false, ratio: galleryImageRatio(prompt.images[0]?.id) })
  const current = image.cover === cover ? image : { cover, attempt: 0, status: 'loading', originalFallback: false, ratio: galleryImageRatio(prompt.images[0]?.id) }
  const ratio = current.ratio ?? 4 / 3
  // A user retry goes back through the same authorization route for a new signed
  // redirect. A failed thumbnail gets one authorized-original fallback; never
  // construct a Storage URL or repeatedly retry a failed original.
  const source = current.originalFallback ? original : cover
  const src = source?.startsWith('/api/gallery/images/') && current.attempt
    ? source + (source.includes('?') ? '&' : '?') + 'retry=' + current.attempt : source
  const failed = Boolean(cover && current.status === 'failed')
  return (
    <article className="gallery-card group relative min-w-0" data-image-failed={failed || undefined}>
      <Link to={`/prompts/${prompt.id}`} onClick={onOpen} className="gallery-card-link block min-w-0" aria-label={prompt.title}>
        <div className="gallery-card-image relative overflow-hidden" style={{ aspectRatio: ratio }}>
          {cover && !failed ? <>
            <img
              key={src}
              src={src}
              alt={prompt.images[0]?.alt_text || prompt.title}
              className={`gallery-card-media absolute inset-0 h-full w-full object-contain ${current.status === 'loaded' ? '' : 'opacity-0'}`}
              onLoad={event => {
                const { naturalWidth, naturalHeight } = event.currentTarget
                rememberGalleryImageRatio(prompt.images[0].id, naturalWidth, naturalHeight)
                setImage({ ...current, status: 'loaded', ratio: naturalWidth / naturalHeight })
              }}
              onError={() => setImage(!current.originalFallback && cover !== original ? { ...current, originalFallback: true, status: 'loading' } : { ...current, status: 'failed' })}
              loading={priority ? 'eager' : 'lazy'}
              decoding="async"
            />
            {current.status === 'loading' && <div role="status" className="absolute inset-0 grid place-content-center gap-2 text-center text-xs text-stone-500"><LoaderCircle size={24} aria-hidden="true" className="mx-auto animate-spin" />圖片載入中…</div>}
          </> : <div role="img" aria-label={cover ? '參考圖片暫時無法載入' : '尚無參考圖片'} className="absolute inset-0 grid place-content-center gap-2 text-center text-xs text-stone-500">
            <Images size={36} strokeWidth={1.25} aria-hidden="true" className="mx-auto" />
            <span>{cover ? '圖片載入失敗' : '尚無參考圖片'}</span>
          </div>}
          <div className="gallery-card-caption"><h2>{prompt.title}</h2></div>
        </div>
      </Link>
      {failed && <div className="gallery-card-retry pointer-events-none absolute inset-0 flex items-end justify-center pb-3">
        <button type="button" className="btn-secondary pointer-events-auto gap-1 px-3 text-xs" aria-label={`重試圖片：${prompt.title}`} onClick={event => { event.currentTarget.closest('article')?.querySelector('a')?.focus({ preventScroll: true }); setImage({ ...current, attempt: current.attempt + 1, originalFallback: false, status: 'loading' }) }}><RotateCcw size={14} aria-hidden="true" />重試圖片</button>
      </div>}
    </article>
  )
}
