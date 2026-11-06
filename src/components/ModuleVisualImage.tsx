import { LoaderCircle, RotateCcw } from 'lucide-react'
import { useRef, useState } from 'react'
import type { ModuleImage } from '../lib/moduleModel'
import type { ModuleSnapshot } from '../lib/moduleMotion'
const ratios = new Map<string, number>()
export function ModuleVisualImage({ image, preview, recover, snapshot }: { image: ModuleImage; preview: boolean; recover: () => void; snapshot?: ModuleSnapshot }) {
  const incomingThumbnail = image.thumbnail_url || image.url, incomingOriginal = image.url
  const [thumbState, setThumbState] = useState({ url: incomingThumbnail, status: 'loading' }), [fullState, setFullState] = useState({ url: incomingOriginal, status: 'loading' })
  // Immutable image IDs: re-signing must not discard decoded pixels or redownload them.
  const thumbnail = thumbState.status === 'loaded' ? thumbState.url : incomingThumbnail
  const original = fullState.status === 'loaded' ? fullState.url : incomingOriginal
  const thumb = thumbState.url === thumbnail ? thumbState.status : 'loading', full = fullState.url === original ? fullState.status : 'loading'
  const setThumb = (status: string) => setThumbState({url: thumbnail, status}), setFull = (status: string) => setFullState({url: original, status})
  const [attempt, setAttempt] = useState(0)
  const [ratio, setRatio] = useState(ratios.get(image.id) ?? (snapshot?.imageId === image.id ? snapshot.ratio : 4 / 5))
  const frame = useRef<HTMLDivElement>(null)
  const hasSnapshot = snapshot?.imageId === image.id
  const ready = preview ? full === 'loaded' : thumb === 'loaded'
  const failed = preview ? !original || full === 'failed' : !thumbnail || thumb === 'failed'
  const fallback = thumb === 'loaded' || hasSnapshot
  const decode = async (node: HTMLImageElement, complete: (value: string) => void) => {
    const source = node.currentSrc
    try { await node.decode(); if (!node.isConnected || source !== node.currentSrc) return; const value = node.naturalWidth / node.naturalHeight; ratios.set(image.id, value); if (ratios.size > 500) ratios.delete(ratios.keys().next().value!); setRatio(value); complete('loaded') }
    catch { if (node.isConnected) complete('failed') }
  }
  return <div ref={frame} className="module-visual-image" data-image-id={image.id} data-ready={ready || undefined} style={{ aspectRatio: ratio, "--module-image-ratio": ratio } as React.CSSProperties}>
    {hasSnapshot && <div className="module-decoded-preview" ref={node => { if (node && !node.firstChild) { const canvas = snapshot.canvas.cloneNode() as HTMLCanvasElement; canvas.getContext('2d')?.drawImage(snapshot.canvas, 0, 0); node.append(canvas) } }} />}
    {thumbnail && <img key={'thumb/'+thumbnail+(preview ? '' : '/'+attempt)} src={thumbnail} alt={image.alt_text || '模組參考圖片'} loading={preview ? 'eager' : 'lazy'} decoding="async" onLoad={event => void decode(event.currentTarget, setThumb)} onError={() => { setThumb('failed'); if (!preview) recover() }} className={'module-visual-thumbnail'+(thumb === 'loaded' ? ' is-loaded' : '')} />}
    {preview && original && <img key={'original/'+original+'/'+attempt} src={original} alt="" decoding="async" onLoad={event => void decode(event.currentTarget, setFull)} onError={() => { setFull('failed'); recover() }} className={'module-visual-original'+(full === 'loaded' ? ' is-loaded' : '')} />}
    {!ready && !failed && <span role="status" className="module-image-status"><LoaderCircle size={18} className="animate-spin" aria-hidden="true" />{preview && fallback ? '載入原圖中…' : '圖片載入中…'}</span>}
    {failed && <div className="module-image-error"><span role="status">圖片暫時無法載入{preview && fallback ? '，目前顯示預覽圖' : ''}</span><button type="button" aria-label="重試圖片" onClick={() => { setAttempt(value => value + 1); if (preview) setFull('loading'); else setThumb('loading'); if (!preview) frame.current?.closest('article')?.querySelector<HTMLButtonElement>('button[aria-label^="預覽 "]')?.focus({preventScroll:true}); recover() }}><RotateCcw size={17} aria-hidden="true" />重試圖片</button></div>}
  </div>
}
