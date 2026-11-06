import { ArrowLeft, Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { ModuleTagsPanel } from './ModuleTagsPanel'
import { getTaxonomy } from '../../lib/data'
import { requireSupabase } from '../../lib/supabase'
import { mutateGalleryTaxonomy } from '../../lib/galleryTaxonomy'
import type { Category, Tag } from '../../types'

export function TaxonomyPage() {
  const [params, setParams] = useSearchParams()
  const moduleView = params.get('scope') === 'modules'
  const tabs = useRef<HTMLDivElement>(null)
  const changeView = (modules: boolean) => setParams(current => { const next = new URLSearchParams(current); if (modules) next.set('scope', 'modules'); else next.delete('scope'); return next })
  const [categories, setCategories] = useState<Category[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [categoryName, setCategoryName] = useState('')
  const [tagName, setTagName] = useState('')
  const [error, setError] = useState('')

  const load = () => getTaxonomy().then((data) => { setCategories(data.categories); setTags(data.tags) }).catch((reason: unknown) => setError(reason instanceof Error ? reason.message : '載入失敗'))
  useEffect(() => { void load() }, [])

  const add = async (table: 'categories' | 'tags', name: string, clear: () => void, event: FormEvent) => {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return
    setError('')
    try { await mutateGalleryTaxonomy(requireSupabase(), table, 'add', trimmed); clear(); load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : '操作未確認；請停止重試並核對操作結果。') }
  }
  const remove = async (table: 'categories' | 'tags', id: string, name: string) => {
    if (!window.confirm(`確定刪除“${name}”嗎？`)) return
    try { await mutateGalleryTaxonomy(requireSupabase(), table, 'delete', name, id); load() }
    catch (reason) { setError(reason instanceof Error ? reason.message : '操作未確認；請停止重試並核對操作結果。') }
  }

  const panel = (title: string, table: 'categories' | 'tags', items: Category[] | Tag[], value: string, setValue: (value: string) => void) => <div className="admin-panel admin-taxonomy-panel"><h2>{title}<span className="admin-count">{items.length}</span></h2><form className="mt-5 flex min-w-0 gap-2" onSubmit={(event) => void add(table, value, () => setValue(''), event)}><input className="field min-w-0 flex-1" aria-label={`${title}名稱`} value={value} onChange={(event) => setValue(event.target.value)} placeholder={`新${title.slice(0, -2)}名稱`} maxLength={40} /><button className="btn-primary shrink-0 px-4" aria-label={`新增${title}`}><Plus size={17} /></button></form><div className="admin-taxonomy-items mt-5">{items.map((item) => <div key={item.id} className="flex min-w-0 items-center justify-between gap-2 py-3"><span className="min-w-0 break-all text-sm">{item.name}</span><button onClick={() => void remove(table, item.id, item.name)} className="grid size-11 shrink-0 place-items-center rounded-full text-stone-600 hover:bg-red-50 hover:text-red-600" aria-label={`刪除 ${item.name}`}><Trash2 size={15} /></button></div>)}{!items.length && <p className="py-5 text-sm text-stone-600">暫無內容</p>}</div></div>

  return <section className="admin-page"><Link to="/admin" className="mb-7 inline-flex items-center gap-2 text-sm text-stone-500 hover:text-ink"><ArrowLeft size={16} />返回管理</Link><h1 className="admin-title">分類與標籤</h1><div ref={tabs} className="admin-taxonomy-tabs" role="tablist" aria-label="管理標籤範圍" onKeyDown={event => { const index = event.key === 'End' ? 1 : event.key === 'Home' ? 0 : event.key === 'ArrowRight' || event.key === 'ArrowLeft' ? (moduleView ? 0 : 1) : -1; if (index < 0) return; event.preventDefault(); changeView(index === 1); tabs.current?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus() }}><button type="button" id="prompt-taxonomy-tab" role="tab" aria-selected={!moduleView} aria-controls="prompt-taxonomy-panel" tabIndex={moduleView ? -1 : 0} onClick={() => changeView(false)}>提示詞</button><button type="button" id="module-taxonomy-tab" role="tab" aria-selected={moduleView} aria-controls="module-taxonomy-panel" tabIndex={moduleView ? 0 : -1} onClick={() => changeView(true)}>模組</button></div><div id="prompt-taxonomy-panel" role="tabpanel" aria-labelledby="prompt-taxonomy-tab" hidden={moduleView}>{error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}<div className="admin-taxonomy-grid">{panel('分類管理', 'categories', categories, categoryName, setCategoryName)}{panel('標籤管理', 'tags', tags, tagName, setTagName)}</div></div><div id="module-taxonomy-panel" role="tabpanel" aria-labelledby="module-taxonomy-tab" hidden={!moduleView}>{moduleView && <ModuleTagsPanel />}</div></section>
}
