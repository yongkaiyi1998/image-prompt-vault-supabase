import { Check, ChevronDown, ChevronUp, Copy, Plus, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import '../pages/Detail.css'
import { publicModules } from '../lib/publicModules'
import { PublicModuleError } from '../lib/publicModuleApi'
import { moduleTypeLabel, type ModuleRecord } from '../lib/moduleModel'
import { useModuleBuilder } from '../contexts/moduleBuilderContext'
import { moveModuleImage, type ModuleSnapshot } from '../lib/moduleMotion'
import { ModuleImages } from './ModuleImages'
import { ErrorMessage } from './Status'

export function ModulePreview({ id, onClose, snapshot, initial }: { id: string; onClose: () => void; snapshot?: ModuleSnapshot; initial?: ModuleRecord }) {
  const dialog = useRef<HTMLDialogElement>(null), layer = useRef<HTMLDivElement>(null)
  const closing = useRef(false), disposed = useRef(false), completed = useRef(false)
  const animation = useRef<Animation>(), exitTimer = useRef<ReturnType<typeof setTimeout>>()
  const [record, setRecord] = useState<ModuleRecord | null>(null), [denied, setDenied] = useState(false)
  const [error, setError] = useState(''), [retry, setRetry] = useState(0), [copyStatus, setCopyStatus] = useState('')
  const [expanded, setExpanded] = useState(false)
  const shown = denied ? null : record ?? (initial?.id === id ? initial : null)
  const { entries, toggle } = useModuleBuilder()
  const selected = entries.some(entry => entry.id === id)
  const hasSnapshot = Boolean(snapshot && !denied && (!record || record.module_images.some(image => image.id === snapshot.imageId)))
  useLayoutEffect(() => {
    disposed.current = false; closing.current = false; completed.current = false
    const previous = document.activeElement as HTMLElement | null, node = dialog.current!
    node.showModal()
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { disposed.current = true; animation.current?.cancel(); clearTimeout(exitTimer.current); node.close(); document.body.style.overflow = overflow; if (previous?.isConnected && previous.getClientRects().length) previous.focus({ preventScroll: true }); else document.querySelector<HTMLElement>('#main-content')?.focus({ preventScroll: true }) }
  }, [])
  // The card seed and decoded pixels mount synchronously; the hero never awaits detail data.
  useLayoutEffect(() => {
    const target = dialog.current?.querySelector<HTMLElement>('.module-visual-image'), host = layer.current
    if (!snapshot || !target || !host) { host?.replaceChildren(); if (dialog.current) delete dialog.current.dataset.arriving; return }
    const motion = moveModuleImage(snapshot, target, host)
    animation.current = motion
    if (motion) dialog.current!.dataset.arriving = 'true'
    const clear = () => { if (animation.current === motion) { host.replaceChildren(); if (dialog.current) delete dialog.current.dataset.arriving } }
    if (motion) void motion.finished.then(clear, clear)
    const cancel = () => { motion?.cancel(); clear() }
    window.addEventListener('resize', cancel)
    return () => { cancel(); window.removeEventListener('resize', cancel) }
  }, [snapshot])
  useLayoutEffect(() => {
    if (!hasSnapshot) { animation.current?.cancel(); layer.current?.replaceChildren(); if (dialog.current) delete dialog.current.dataset.arriving }
  }, [hasSnapshot])
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    publicModules.detail(id, controller.signal).then(({ data }) => {
      if (!controller.signal.aborted) { setRecord(data); setDenied(false) }
    }).catch(reason => {
      if (controller.signal.aborted) return
      const unavailable = reason instanceof PublicModuleError && [401, 403, 404].includes(reason.status)
      if (unavailable) { setDenied(true); setRecord(null) }
      setError(unavailable ? '模組已刪除、取消發佈或無法存取' : reason instanceof Error ? reason.message : '載入失敗')
    })
    return () => controller.abort()
  }, [id, retry])
  const copy = async () => {
    if (typeof record?.content !== 'string' || denied) return
    setCopyStatus('')
    try { await navigator.clipboard.writeText(record.content); setCopyStatus('已複製模組原文') }
    catch { setCopyStatus('複製失敗，請從原始內容選取文字後手動複製') }
  }
  const requestClose = () => {
    if (closing.current) return
    closing.current = true
    const finish = () => { if (!disposed.current && !completed.current) { completed.current = true; onClose() } }
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !dialog.current?.animate) { finish(); return }
    animation.current?.cancel()
    const node = dialog.current, host = layer.current
    node.scrollTop = 0
    const target = node.querySelector<HTMLElement>('.module-visual-image')
    const hero = hasSnapshot && snapshot && target?.dataset.imageId === snapshot.imageId && host ? moveModuleImage(snapshot, target, host, true) : undefined
    if (hero) node.dataset.reversing = 'true'
    animation.current = hero || node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-out', fill: 'forwards' })
    void animation.current.finished.then(finish, finish)
    exitTimer.current = setTimeout(finish, 300)
  }
  const latestClose = useRef(requestClose)
  latestClose.current = requestClose
  useEffect(() => { const back = () => latestClose.current(); window.addEventListener('popstate', back); return () => window.removeEventListener('popstate', back) }, [])
  const copied = copyStatus === '已複製模組原文'
  const content = denied ? undefined : record?.content
  const isLong = typeof content === 'string' && (content.length > 450 || content.split(/\r?\n/).length > 14)
  return <dialog ref={dialog} aria-labelledby="module-preview-title" onCancel={event => { event.preventDefault(); requestClose() }} onClick={event => { if (event.target === event.currentTarget) requestClose() }} className="gallery-detail-dialog module-preview module-preview-unified">
    <article data-detail className="detail-shell detail-shell-modal module-preview-shell">
      <div className="detail-toolbar module-preview-toolbar">
        <button type="button" autoFocus className="detail-return module-preview-close" onClick={requestClose}><X size={18} aria-hidden="true" />關閉</button>
        {shown && <button type="button" aria-pressed={selected} className="module-select" onClick={() => toggle(id)}>{selected ? <Check size={17} aria-hidden="true" /> : <Plus size={17} aria-hidden="true" />}{selected ? '從 Builder 移除' : '加入 Builder'}</button>}
      </div>
      <div className="detail-layout module-preview-layout" data-images={Boolean(shown?.module_images.length) || undefined}>
        <header className="detail-heading module-preview-heading"><h2 id="module-preview-title" className="detail-title">{shown?.name ?? (denied ? '無法載入模組' : '模組預覽')}</h2></header>
        {shown?.module_images.length ? <aside className="detail-media module-preview-references" aria-label="模組參考圖片"><ModuleImages id={id} images={shown.module_images} presentation="preview" snapshot={hasSnapshot ? snapshot : undefined} onUnavailable={() => { setDenied(true); setRecord(null); setError('模組已刪除、取消發佈或無法存取') }} /></aside> : null}
        <div className="detail-information module-preview-information">
          {shown && <><div className="module-preview-chips detail-tags"><span className="gallery-tag gallery-tag-category module-chip-type">{moduleTypeLabel(shown.module_type)}</span>{shown.module_tag_links.map(({ tag }) => <span key={tag.id} className="gallery-tag">{tag.name}</span>)}</div>{shown.description && <p className="detail-description">{shown.description}</p>}</>}
          {!shown && !error && <p role="status" className="detail-muted">正在重新確認模組存取狀態…</p>}
          {error && <ErrorMessage message={error} onRetry={() => setRetry(value => value + 1)} />}
          {!denied && <><section className="detail-prompt module-original-content" aria-labelledby="module-content-title"><h3 id="module-content-title">完整原始內容</h3>{typeof content === 'string' ? <><pre id="module-prompt-content" className={'detail-prompt-text' + (isLong && !expanded ? ' detail-prompt-collapsed' : '')}>{content}</pre>{isLong && <button type="button" className="detail-expand module-expand" aria-expanded={expanded} aria-controls="module-prompt-content" onClick={() => setExpanded(value => !value)}>{expanded ? '收合完整內容' : '展開完整內容'}{expanded ? <ChevronUp size={16} aria-hidden="true" /> : <ChevronDown size={16} aria-hidden="true" />}</button>}</> : !record && !error ? <div className="module-content-pending" role="status"><span>正在載入完整內容…</span><i /><i /><i /></div> : <p className="module-content-unavailable">完整內容暫時無法提供。</p>}</section>
          <div className="detail-copy"><button type="button" className="btn-primary detail-copy-button module-copy" aria-label="複製模組原文" data-copied={copied || undefined} disabled={typeof content !== 'string'} onClick={() => void copy()}>{copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? '已複製模組原文' : '複製模組原文'}</button><p role="status" aria-live="polite" className={copyStatus.startsWith('複製失敗') ? 'module-copy-status detail-copy-error' : 'module-copy-status detail-muted'}>{copyStatus}</p></div></>}
          {shown && !shown.module_images.length && <p className="module-no-reference">無參考圖片</p>}
        </div>
      </div>
    </article>
    <div ref={layer} aria-hidden="true" className="gallery-transition-image module-transition-image" />
  </dialog>
}
