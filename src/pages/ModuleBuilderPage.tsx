import { ArrowDown, ArrowUp, Check, ChevronDown, Copy, GripVertical, Images, Plus, RotateCcw, TriangleAlert, Trash2, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useModuleBuilder } from '../contexts/moduleBuilderContext'
import { assemblePrompt, repeatedTypes, type BuilderEntry } from '../lib/builderState'
import { moduleTypeLabel } from '../lib/moduleModel'
import { captureModuleImage, type ModuleSnapshot } from '../lib/moduleMotion'
import { useBuilderReorder } from '../lib/useBuilderReorder'
import { ModuleImages } from '../components/ModuleImages'
import './Builder.css'

type Reorder = ReturnType<typeof useBuilderReorder>
function BuilderCard({ entry, index, count, reorder, onImage, onCopy, focusAfterRemove }: {
  entry: BuilderEntry; index: number; count: number; reorder: Reorder
  onImage: (id: string) => void; onCopy: (entry: BuilderEntry) => void; focusAfterRemove?: string
}) {
  const { toggle, edit, reset, retry, refreshImages } = useModuleBuilder()
  const [expanded, setExpanded] = useState(false)
  const name = entry.module?.name ?? '模組待載入'
  const images = entry.module?.module_images ?? []
  const content = entry.edited ?? entry.module?.content ?? ''
  const dirty = entry.edited !== undefined && entry.edited !== entry.module?.content
  const available = Boolean(entry.module && !entry.missing)
  const editorId = 'builder-editor-' + entry.id
  return <li className={'builder-card' + (reorder.drag?.id === entry.id ? ' is-dragging' : '')} data-builder-id={entry.id} data-module-id={entry.id}>
    <article>
      <div className={'builder-card-heading' + (!images.length ? ' without-image' : '')}>
        {!!images.length && available && <div className="builder-thumbnail">
          <ModuleImages id={entry.id} images={images} thumbnail presentation="card" onRecover={refreshImages} />
          <button type="button" className="builder-thumbnail-open" aria-label={'檢視圖片 · ' + name} onClick={() => onImage(entry.id)} />
          {images.length > 1 && <span className="builder-image-count" aria-hidden="true"><Images size={12} />{images.length}</span>}
        </div>}
        <div className="builder-card-identity">
          <h3><button type="button" aria-expanded={expanded} aria-controls={editorId} onClick={() => setExpanded(value => !value)} className="builder-disclosure"><span>{name}</span><ChevronDown size={18} aria-hidden="true" /></button></h3>
          <div className="builder-card-meta">{entry.module && <span className="module-chip module-chip-type">{moduleTypeLabel(entry.module.module_type)}</span>}{dirty && <span className="builder-edited">已暫時修改</span>}<span className="builder-position">{index + 1} / {count}</span></div>
          {(!available || entry.error) && <div className="builder-unavailable" role={entry.error ? 'alert' : 'status'}>{entry.error ? <><p>{entry.missing ? '模組已刪除、取消發佈或無法存取，不會加入組合。' : entry.error}</p><button type="button" onClick={retry}>重新載入</button></> : '載入完整內容中…'}</div>}
        </div>
      </div>
      <div className="builder-card-tools">
        <div role="group" aria-label={'排序 · ' + name}>
          <button type="button" className="builder-drag-handle" aria-label={'拖曳排序 · ' + name} aria-describedby="builder-sort-help" onPointerDown={event => reorder.start(entry.id, event)}><GripVertical size={19} aria-hidden="true" /></button>
          <button type="button" disabled={index === 0} aria-label={'上移 ' + name} onClick={() => reorder.moveTo(entry.id, index - 1)}><ArrowUp size={17} aria-hidden="true" /></button>
          <button type="button" disabled={index === count - 1} aria-label={'下移 ' + name} onClick={() => reorder.moveTo(entry.id, index + 1)}><ArrowDown size={17} aria-hidden="true" /></button>
        </div>
        <button type="button" className="builder-remove" aria-label={'移除 ' + name} onClick={() => { toggle(entry.id); requestAnimationFrame(() => {
          const target = focusAfterRemove ? document.querySelector<HTMLButtonElement>('[data-builder-id="' + CSS.escape(focusAfterRemove) + '"] .builder-disclosure') : document.querySelector<HTMLAnchorElement>('.builder-empty a')
          target?.focus({ preventScroll: true }); target?.scrollIntoView({ block: 'nearest' })
        }) }}><Trash2 size={16} aria-hidden="true" /><span>移除</span></button>
      </div>
      {entry.sourceChanged && available && <p role="status" className="builder-note">原始模組已更新；你的暫時編輯已保留。<button type="button" disabled={!!entry.error} className="builder-text-action" onClick={() => reset(entry.id)}>載入最新原文</button></p>}
      <div id={editorId} className="builder-editor" hidden={!expanded}>
        {available && <>
          <label className="label" htmlFor={editorId + '-text'}>暫時編輯內容 · {name}</label>
          <textarea id={editorId + '-text'} name={'module-content-' + entry.id} autoComplete="off" className="field" value={content} onChange={event => edit(entry.id, event.target.value)} />
          {content === '' && <p className="builder-note">內容已清空；這是目前的編輯內容。</p>}
          <div className="builder-editor-tools"><button type="button" className="builder-text-action" aria-label={'複製內容 · ' + name} disabled={!!entry.error || typeof (entry.edited ?? entry.module?.content) !== 'string'} onClick={() => onCopy(entry)}><Copy size={15} aria-hidden="true" />複製內容</button>{entry.edited !== undefined && <button type="button" disabled={!!entry.error} className="builder-text-action" onClick={() => reset(entry.id)}><RotateCcw size={15} aria-hidden="true" />還原原文</button>}</div>
        </>}
      </div>
    </article>
  </li>
}

function BuilderImageViewer({ entry, snapshot, onClose }: { entry: BuilderEntry; snapshot?: ModuleSnapshot; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const { refreshImages } = useModuleBuilder()
  useLayoutEffect(() => {
    const node = dialog.current!, previous = document.activeElement as HTMLElement | null
    const overflow = document.body.style.overflow
    node.showModal(); document.body.style.overflow = 'hidden'
    return () => { node.close(); document.body.style.overflow = overflow; if (previous?.isConnected) previous.focus({ preventScroll: true }); else document.querySelector<HTMLElement>('#main-content')?.focus({ preventScroll: true }) }
  }, [])
  return <dialog ref={dialog} className="gallery-lightbox builder-image-viewer" aria-label="圖片放大預覽" onCancel={event => { event.preventDefault(); onClose() }} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="builder-viewer-layout"><div className="builder-viewer-heading"><h2>{entry.module?.name}</h2><button type="button" className="lightbox-close" aria-label="關閉圖片預覽" onClick={onClose}><X size={22} aria-hidden="true" /></button></div>
      <div className="builder-viewer-media"><ModuleImages id={entry.id} images={entry.module?.module_images ?? []} presentation="preview" snapshot={snapshot} onRecover={refreshImages} onUnavailable={refreshImages} /></div>
    </div>
  </dialog>
}

export function ModuleBuilderPage() {
  const { entries, move } = useModuleBuilder()
  const [params] = useSearchParams()
  const [tab, setTab] = useState('edit'), [copyStatus, setCopyStatus] = useState('')
  const [viewing, setViewing] = useState<{ id: string; snapshot?: ModuleSnapshot } | null>(null)
  const reorder = useBuilderReorder(entries.map(entry => entry.id), move)
  const assembled = assemblePrompt(entries), conflicts = repeatedTypes(entries)
  const incomplete = entries.some(entry => !entry.module || entry.missing || entry.error)
  const viewed = entries.find(entry => entry.id === viewing?.id && entry.module && !entry.missing && entry.module.module_images.length)
  useEffect(() => { setCopyStatus('') }, [assembled])
  useEffect(() => { if (viewing && !viewed) setViewing(null) }, [viewing, viewed])
  useEffect(() => { if (!copyStatus.startsWith('已複製')) return; const timer = setTimeout(() => setCopyStatus(''), 2500); return () => clearTimeout(timer) }, [copyStatus])
  const copy = async () => {
    try { await navigator.clipboard.writeText(assembled); setCopyStatus('已複製完整提示詞') }
    catch { setCopyStatus('複製失敗，請從預覽選取文字後手動複製') }
  }
  const copyModule = async (entry: BuilderEntry) => {
    const content = entry.edited ?? entry.module?.content
    if (!entry.module || entry.missing || entry.error || typeof content !== 'string') return
    setCopyStatus('')
    try { await navigator.clipboard.writeText(content); setCopyStatus('已複製模組內容：' + entry.module.name) }
    catch { setCopyStatus('複製失敗，請從模組內容選取文字後手動複製') }
  }
  const copyButton = (mobile = false) => <button type="button" disabled={!assembled || incomplete} className={'builder-copy btn-primary' + (mobile ? ' builder-copy-mobile' : '')} data-copied={copyStatus === '已複製完整提示詞' || undefined} onClick={() => void copy()}>{copyStatus === '已複製完整提示詞' ? <Check size={17} aria-hidden="true" /> : <Copy size={17} aria-hidden="true" />}複製完整提示詞</button>
  return <div className="builder-page">
    <header className="builder-heading"><h1>提示詞組合</h1><Link className="builder-library-link" to={'/modules?' + params}><Plus size={16} aria-hidden="true" />加入模組</Link><p>將靈感排成你的提示詞。編輯只影響這一次組合。</p></header>
    {!!conflicts.length && <p role="status" className="builder-conflict"><TriangleAlert size={16} aria-hidden="true" /><span>已選取多個 {conflicts.map(moduleTypeLabel).join('、')} 模組，請檢查內容是否衝突。</span></p>}
    <p id="builder-sort-help" className="sr-only">拖動把手調整順序；也可使用上移、下移按鈕。按 Escape 取消拖曳。</p>
    {!!entries.length && <div role="tablist" aria-label="Builder 工作區" className="builder-tabs">{[['edit', '編輯模組'], ['preview', '組合預覽']].map(([value, label]) => <button type="button" key={value} role="tab" id={'builder-tab-' + value} aria-controls={'builder-panel-' + value} aria-selected={tab === value} tabIndex={tab === value ? 0 : -1} onKeyDown={event => { if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) { event.preventDefault(); const next = event.key === 'Home' ? 'edit' : event.key === 'End' ? 'preview' : tab === 'edit' ? 'preview' : 'edit'; setTab(next); document.getElementById('builder-tab-' + next)?.focus() } }} onClick={() => setTab(value)}>{label}</button>)}</div>}
    {!entries.length ? <section className="builder-empty"><div className="builder-empty-icon"><Plus size={24} aria-hidden="true" /></div><h2>從一片靈感開始</h2><p>到模組庫選取角色、場景或光影，開始你的第一個組合。</p><Link to="/modules" className="btn-primary">探索模組</Link></section> : <div className="builder-workspace" data-view={tab}>
      <section id="builder-panel-edit" role="tabpanel" aria-labelledby="builder-tab-edit" className="builder-edit-panel">
        <div className="builder-section-heading"><h2>編輯模組 <span>{entries.length}</span></h2><p>展開編輯，拖動排序</p></div>
        <ol ref={reorder.list} className="builder-card-list" aria-label="選取的模組">{entries.map((entry, index) => <BuilderCard key={entry.id} entry={entry} index={index} count={entries.length} reorder={reorder} focusAfterRemove={entries[index + 1]?.id ?? entries[index - 1]?.id} onImage={id => setViewing({ id, snapshot: captureModuleImage(id) })} onCopy={entry => void copyModule(entry)} />)}{reorder.drag && <li aria-hidden="true" className="builder-insertion" style={{ top: reorder.drag.line }} />}</ol>
        <p className="builder-note builder-persistence-note">選取與順序保留於此分頁；暫時編輯不會更新原始模組，重新整理或關閉分頁後將會遺失。</p>
      </section>
      <section id="builder-panel-preview" role="tabpanel" aria-labelledby="builder-tab-preview" className="builder-preview-panel">
        <div className="builder-preview-heading"><div><h2>組合預覽</h2><p>{entries.length} 個模組 <span aria-hidden="true">·</span> {assembled.length.toLocaleString()} 字元</p></div>{copyButton()}</div>
        {incomplete && <p role="status" className="builder-incomplete">部分模組尚未載入或無法存取；請重試或移除後再複製。</p>}
        <pre tabIndex={0} aria-label="完整組合提示詞">{assembled || (incomplete ? '等待模組內容…' : '內容已清空，可編輯模組或還原原文。')}</pre>
        <p className="builder-preview-note">保留原文與換行，以空行和 --- 分隔。</p>
      </section>
    </div>}
    <p role="status" aria-live="polite" className="builder-feedback">{copyStatus}</p>
    <span role="status" aria-live="polite" className="sr-only">{reorder.announcement}</span>
    {!!entries.length && <div className="builder-mobile-bar"><span>{incomplete ? '請先處理無法載入的模組' : entries.length + ' 個模組 · 完整原文'}<span aria-hidden="true">{copyStatus ? ' · ' + copyStatus : ''}</span></span>{copyButton(true)}</div>}
    {viewed && viewing && <BuilderImageViewer key={viewed.id} entry={viewed} snapshot={viewing.snapshot} onClose={() => setViewing(null)} />}
  </div>
}
