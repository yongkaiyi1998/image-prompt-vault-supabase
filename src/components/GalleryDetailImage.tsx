import { Images, LoaderCircle, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import { galleryImageRatio, rememberGalleryImageRatio } from '../lib/galleryImageRatio'
import { GalleryImage } from './GalleryImage'
import { galleryThumbnailUrl } from '../lib/galleryImageUrl'

export function GalleryDetailImage({ id, src, alt, onOpen, onReady, onRatio, hasPreview = false }: { id: string; src: string; alt: string; onOpen?: () => void; onReady?: () => void; onRatio?: (ratio: number) => void; hasPreview?: boolean }) {
  const [status, setStatus] = useState('loading')
  const [thumbnailReady, setThumbnailReady] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const container = useRef<HTMLDivElement>(null)
  const ratio = galleryImageRatio(id) ?? 4 / 3
  const url = attempt && /^\/api\/(admin\/)?gallery\/images\//.test(src) ? src + (src.includes('?') ? '&' : '?') + 'retry=' + attempt : src
  const thumbnail = onOpen && !hasPreview ? galleryThumbnailUrl(src) : undefined
  const previewVisible = hasPreview || thumbnailReady
  const image = <GalleryImage key={attempt} src={url} alt={alt} decoding="async" draggable={false}
    onLoad={async event => {
      const element = event.currentTarget, source = element.currentSrc
      try {
        await element.decode()
        if (!element.isConnected || element.currentSrc !== source) return
        rememberGalleryImageRatio(id, element.naturalWidth, element.naturalHeight)
        onRatio?.(element.naturalWidth / element.naturalHeight)
        setStatus('loaded'); onReady?.()
      } catch { if (element.isConnected) setStatus('failed') }
    }}
    onError={() => setStatus('failed')} onUnavailable={() => setStatus('failed')}
    className={'detail-main-image object-contain' + (status === 'loaded' ? ' is-loaded' : '')} />
  return <div ref={container} tabIndex={-1} className={'detail-image' + (!onOpen ? ' detail-lightbox-image' : '')} style={{ '--image-ratio': ratio } as React.CSSProperties}>
    {thumbnail && <GalleryImage src={thumbnail} alt="" aria-hidden="true" decoding="async" draggable={false} className={'detail-thumbnail-preview' + (thumbnailReady ? ' is-loaded' : '')} onLoad={async event => {
      const node = event.currentTarget, source = node.currentSrc
      try {
        await node.decode()
        if (!node.isConnected || node.currentSrc !== source) return
        rememberGalleryImageRatio(id, node.naturalWidth, node.naturalHeight)
        onRatio?.(node.naturalWidth / node.naturalHeight); setThumbnailReady(true)
      } catch { if (node.isConnected) setThumbnailReady(false) }
    }} onError={() => setThumbnailReady(false)} onUnavailable={() => setThumbnailReady(false)} />}
    {status !== 'failed' ? onOpen ? <button type="button" onClick={onOpen} aria-label="點擊放大查看圖片" className="detail-image-open">{image}</button> : image : <div role="img" aria-label="參考圖片暫時無法載入" className="detail-image-error"><Images size={32} aria-hidden="true" /><span>圖片載入失敗{previewVisible ? '，目前顯示預覽圖' : ''}</span></div>}
    {status === 'loading' && <div role="status" className="detail-image-loading"><LoaderCircle size={18} aria-hidden="true" className="animate-spin" />{previewVisible ? '載入原圖中…' : '圖片載入中…'}</div>}
    {status === 'failed' && <button type="button" className="btn-secondary detail-image-retry" onClick={() => { container.current?.focus({ preventScroll: true }); setAttempt(value => value + 1); setStatus('loading') }}><RotateCcw size={16} aria-hidden="true" />重試圖片</button>}
  </div>
}
