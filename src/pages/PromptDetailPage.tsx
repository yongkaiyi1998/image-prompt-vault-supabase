import { ArrowLeft, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Images, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useParams } from 'react-router-dom'
import './Detail.css'
import { DetailSoundToggle } from '../components/DetailSoundToggle'
import { GalleryImage } from '../components/GalleryImage'
import { GalleryDetailImage } from '../components/GalleryDetailImage'
import { ErrorMessage } from '../components/Status'
import { getPrompt } from '../lib/data'
import { changeFilter } from '../lib/filterParams'
import { galleryImageRatio } from '../lib/galleryImageRatio'
import { readGalleryReturn } from '../lib/galleryNavigation'
import { useAuth } from '../contexts/AuthContext'
import { galleryThumbnailUrl } from '../lib/galleryImageUrl'
import { useDetailGestures } from '../lib/useDetailGestures'
import type { Prompt } from '../types'

function DetailThumbnail({ src, alt, index, selected, onSelect }: { src?: string; alt: string; index: number; selected: boolean; onSelect: () => void }) {
  const [failed, setFailed] = useState(false), [original, setOriginal] = useState(false), [attempt, setAttempt] = useState(0)
  const source = (original ? src : galleryThumbnailUrl(src) ?? src)
  const url = source && attempt ? source + (source.includes('?') ? '&' : '?') + 'retry=' + attempt : source
  return <button type="button" onClick={() => { onSelect(); if (failed) { setFailed(false); setOriginal(false); setAttempt(value => value + 1) } }} aria-label={(failed ? '重試第 ' : '查看第 ') + (index + 1) + ' 張圖片'} aria-pressed={selected}>
    <GalleryImage key={url} src={url} alt={alt} loading="lazy" decoding="async" onLoad={() => setFailed(false)} onError={() => { if (!original && galleryThumbnailUrl(src)) setOriginal(true); else setFailed(true) }} onUnavailable={() => setFailed(true)} className={failed ? 'opacity-0' : undefined} />
    {failed && <span className="thumbnail-unavailable" aria-hidden="true"><Images size={18} /><span>重試</span></span>}
  </button>
}

interface Props {
  modal?: boolean
  mobile?: boolean
  onClose?: () => void
  onStage?: (node: HTMLDivElement | null) => void
  navigation?: ReactNode
  onImageChange?: (id?: string) => void
  onOriginalReady?: (id: string) => void
  onUnavailable?: () => void
  previewImageId?: string
  onPrevious?: () => void
  onNext?: () => void
}
export function PromptDetailPage({ modal = false, mobile = false, onClose, onStage, onOriginalReady, onImageChange, navigation, onUnavailable, previewImageId, onPrevious, onNext }: Props) {
  const { id = '' } = useParams()
  const { session, isAdmin } = useAuth()
  const authorizedUserId = isAdmin ? session?.user.id : undefined
  const authorization = useRef(authorizedUserId)
  authorization.current = authorizedUserId
  const galleryReturn = readGalleryReturn(useLocation().state)
  const [record, setRecord] = useState<{ id: string; value: Prompt | null; authorizedUserId?: string }>()
  const latestRecord = useRef(record)
  latestRecord.current = record
  // Gate the render itself; an effect alone leaves private pixels for one paint.
  const prompt = record?.id === id && (record.value?.is_published || (authorizedUserId && record.authorizedUserId === authorizedUserId)) ? record.value : null
  const [activeImage, setActiveImage] = useState(0)
  const [measured, setMeasured] = useState<{ id: string; ratio: number }>()
  const [copied, setCopied] = useState(false), [copyError, setCopyError] = useState('')
  const [expanded, setExpanded] = useState(false), [error, setError] = useState(''), [retry, setRetry] = useState(0)
  const lightboxRef = useRef<HTMLDialogElement>(null)
  const [lightboxOpen, setLightboxOpen] = useState(false)
  const gestures = useDetailGestures({ id, enabled: modal && Boolean(prompt) && !lightboxOpen && !error, previous: onPrevious, next: onNext, dismiss: mobile ? undefined : onClose })
  const copyReset = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(copyReset.current), [])
  useLayoutEffect(() => {
    if (!prompt) { lightboxRef.current?.close(); setLightboxOpen(false) }
  }, [prompt])
  useEffect(() => {
    const previous = latestRecord.current
    // Public Detail has no session dependency once loaded.
    if (previous?.id === id && previous.value?.is_published) return
    let active = true
    clearTimeout(copyReset.current)
    setRecord({ id, value: null }); setError(''); setActiveImage(0); setMeasured(undefined); setExpanded(false); setCopied(false); setCopyError('')
    if (previous?.id === id && previous.value && !previous.value.is_published && !authorizedUserId) {
      setError('此提示詞無法存取，請重新登入管理員。')
      return
    }
    getPrompt(id).then(result => {
      if (!active) return
      if (!result.is_published && (!authorizedUserId || authorization.current !== authorizedUserId)) throw new Error('此提示詞無法存取，請重新登入管理員。')
      setRecord({ id, value: result, authorizedUserId })
    }).catch((reason: unknown) => {
      if (active) { setError(reason instanceof Error ? reason.message : '提示詞載入失敗'); onUnavailable?.() }
    })
    return () => { active = false }
  }, [id, retry, onUnavailable, authorizedUserId])
  useEffect(() => {
    const previous = document.title
    document.title = (prompt?.title ?? '提示詞詳情') + ' · 靈感匣'
    return () => { document.title = previous }
  }, [prompt?.title])
  const copyPrompt = async () => {
    if (!prompt || (!prompt.is_published && authorization.current !== record?.authorizedUserId)) return
    try {
      await navigator.clipboard.writeText(prompt.content)
      if (!prompt.is_published && authorization.current !== record?.authorizedUserId) return
      setCopyError(''); setCopied(true); clearTimeout(copyReset.current)
      copyReset.current = setTimeout(() => setCopied(false), 1800)
    } catch {
      if (!prompt.is_published && authorization.current !== record?.authorizedUserId) return
      setCopied(false); setCopyError('複製失敗，請檢查瀏覽器的剪貼簿權限後重試。')
    }
  }
  const isLong = Boolean(prompt && (prompt.content.length > 450 || prompt.content.split(/\r?\n/).length > 14))
  const image = prompt?.images[activeImage]
  const selectImage = (index: number) => {
    onImageChange?.(prompt?.images[index]?.id)
    setActiveImage(index)
  }
  const taxonomyLink = (key: 'category' | 'tag', slug: string) => {
    const params = new URLSearchParams(galleryReturn?.search ?? '')
    const values = key === 'tag' ? [...new Set([...params.getAll('tag').map(value => prompt?.tags.find(tag => tag.id === value || tag.slug === value)?.slug ?? value), slug])] : [slug]
    return '/?' + changeFilter(params, key, values)
  }
  const copyButton = <button type="button" disabled={!prompt} className="btn-primary detail-copy-button" data-copied={copied || undefined} onClick={() => void copyPrompt()}><span className="copy-symbol" aria-hidden="true"><Copy size={16} /><Check size={16} /></span>{copied ? '已複製完整提示詞' : '複製完整提示詞'}</button>
  return <article data-detail className={'detail-shell' + (modal ? ' detail-shell-modal' : '')} aria-busy={!prompt && !error}>
    <div className="detail-toolbar">
      {modal && !mobile && <div className="detail-dismiss-region" aria-hidden="true" {...gestures.toolbar}><span /></div>}
      {modal ? !mobile && <button type="button" autoFocus className="detail-return" onClick={onClose} aria-label="關閉提示詞詳情"><X size={18} aria-hidden="true" /><span>關閉</span></button> : <Link className="detail-return" to={galleryReturn?.search ? '/?' + galleryReturn.search : '/'} state={galleryReturn ? { galleryReturn } : undefined}><ArrowLeft size={18} aria-hidden="true" />返回靈感庫</Link>}
      <div className="detail-toolbar-actions"><DetailSoundToggle />{navigation}</div>
    </div>
    <div className="detail-layout">
      <header key={id} className="detail-heading"><h1 id="detail-title" className="detail-title">{prompt?.title ?? (error ? '無法載入提示詞' : '提示詞詳情')}</h1></header>
      <div className="detail-media">
        <div ref={onStage} className="detail-image-well" data-preview-ready={image && previewImageId === image.id || undefined} {...gestures.image} style={{ '--detail-ratio': measured?.id === image?.id ? measured?.ratio : galleryImageRatio(image?.id ?? previewImageId) ?? 4 / 3 } as React.CSSProperties}>
          {image?.public_url ? <GalleryDetailImage key={image.id} id={image.id} src={image.public_url} alt={image.alt_text || prompt!.title} onRatio={ratio => setMeasured({ id: image.id, ratio })} onReady={() => onOriginalReady?.(image.id)} hasPreview={previewImageId === image.id} onOpen={() => { setLightboxOpen(true); lightboxRef.current?.showModal() }} /> : <div role="status" className="detail-image-empty"><Images size={36} aria-hidden="true" /><span>{!prompt && !error ? '正在準備圖片…' : '尚無參考圖片'}</span></div>}
          {prompt && prompt.images.length > 1 && <div className="detail-image-controls"><button type="button" aria-label="上一張圖片" onClick={() => selectImage((activeImage - 1 + prompt.images.length) % prompt.images.length)}><ChevronLeft aria-hidden="true" /></button><span>{activeImage + 1} / {prompt.images.length}</span><button type="button" aria-label="下一張圖片" onClick={() => selectImage((activeImage + 1) % prompt.images.length)}><ChevronRight aria-hidden="true" /></button></div>}
        </div>
        {prompt && prompt.images.length > 1 && <div className="detail-thumbnails">{prompt.images.map((item, index) => <DetailThumbnail key={item.id + item.public_url} src={item.public_url} alt={(prompt.title || '') + ' 預覽 ' + (index + 1)} index={index} selected={activeImage === index} onSelect={() => selectImage(index)} />)}</div>}
      </div>
      <div className="detail-information">
        {error ? <ErrorMessage message={error} onRetry={() => setRetry(value => value + 1)} /> : !prompt ? <p role="status" className="detail-muted">正在載入提示詞…</p> : <>
          {prompt.description && <p className="detail-description">{prompt.description}</p>}
          <div role="group" aria-label="分類與標籤" className="detail-tags">
            {prompt.category && <Link className="gallery-tag gallery-tag-category" to={taxonomyLink('category', prompt.category.slug)} data-selected={[prompt.category.id, prompt.category.slug].includes(new URLSearchParams(galleryReturn?.search).get('category') ?? '') || undefined} aria-label={'篩選分類：' + prompt.category.name}>{prompt.category.name}</Link>}
            {prompt.tags.map(tag => <Link key={tag.id} className="gallery-tag" to={taxonomyLink('tag', tag.slug)} data-selected={new URLSearchParams(galleryReturn?.search).getAll('tag').some(value => value === tag.id || value === tag.slug) || undefined} aria-label={'篩選標籤：' + tag.name}>{tag.name}</Link>)}
          </div>
          <section id="full-prompt" className="detail-prompt">
            <h2>完整提示詞</h2>
            <div className={isLong && !expanded ? 'detail-prompt-text detail-prompt-collapsed' : 'detail-prompt-text'}>{prompt.content.split(/(【[^\r\n】]{1,40}】)/g).map((part, index) => /^【[^\r\n】]{1,40}】$/.test(part) ? <strong key={index}>{part}</strong> : <span key={index}>{part}</span>)}</div>
            {isLong && <button type="button" className="detail-expand" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? '收起內容' : '展開全文'}{expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>}
          </section>
          <div className="detail-copy">{copyButton}<p role="status" aria-live="polite" className={copyError ? 'detail-copy-error' : 'detail-muted'}>{copyError || (copied ? '已複製完整提示詞' : '')}</p></div>
        </>}
      </div>
    </div>
    <dialog ref={lightboxRef} aria-label="圖片放大預覽" onClose={() => setLightboxOpen(false)} className="gallery-lightbox" onClick={event => { if (event.target === event.currentTarget) lightboxRef.current?.close() }}>
      {lightboxOpen && image?.public_url && <GalleryDetailImage key={image.id} id={image.id} src={image.public_url} alt={image.alt_text || prompt!.title} />}
      <button type="button" className="lightbox-close" aria-label="關閉圖片預覽" onClick={() => lightboxRef.current?.close()}><X size={22} aria-hidden="true" /></button>
    </dialog>
  </article>
}
