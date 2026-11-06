import { Edit3, LoaderCircle, Plus, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { GallerySearch } from '../../components/GallerySearch'
import { Loading } from '../../components/Status'
import { createModuleTag, deleteModuleTag, ModuleTagMutationError, readModuleTag, readModuleTags, renameModuleTag, type ModuleTagUsage } from '../../lib/moduleTagManagement'
import { normalizeTagName } from '../../lib/tagSelection'
import { requireSupabase } from '../../lib/supabase'

export function ModuleTagsPanel() {
  const [tags, setTags] = useState<ModuleTagUsage[]>([]), [loading, setLoading] = useState(true)
  const [error, setError] = useState(''), [message, setMessage] = useState(''), [needsReview, setNeedsReview] = useState(false)
  const [name, setName] = useState(''), [query, setQuery] = useState(''), [busy, setBusy] = useState('')
  const [editing, setEditing] = useState<ModuleTagUsage | null>(null), [draft, setDraft] = useState('')
  const focusAfter = useRef<string>()
  const alive = useRef(false), sequence = useRef(0), running = useRef(false)
  const load = useCallback(async (signal?: AbortSignal) => {
    const version = ++sequence.current
    setLoading(true); setError(''); setNeedsReview(true)
    try {
      const rows = await readModuleTags(requireSupabase(), signal)
      if (alive.current && version === sequence.current && !signal?.aborted) { setTags(rows); setNeedsReview(false) }
    } catch (reason) {
      if (alive.current && version === sequence.current && !signal?.aborted) setError(reason instanceof Error ? reason.message : '模組標籤載入失敗。')
    } finally { if (alive.current && version === sequence.current && !signal?.aborted) setLoading(false) }
  }, [])
  useEffect(() => {
    alive.current = true
    const controller = new AbortController(); void load(controller.signal)
    return () => { alive.current = false; controller.abort() }
  }, [load])
  useEffect(() => {
    if (loading || busy || !focusAfter.current) return
    const id = focusAfter.current; focusAfter.current = undefined
    const frame = requestAnimationFrame(() => { const row = document.querySelector<HTMLElement>('[data-module-tag-id="' + CSS.escape(id) + '"]'); (row?.querySelector<HTMLButtonElement>('[data-action=rename]') ?? document.querySelector<HTMLInputElement>('#new-module-tag'))?.focus({ preventScroll: true }) })
    return () => cancelAnimationFrame(frame)
  }, [loading, busy, editing])
  const perform = async (key: string, action: () => Promise<boolean>, success: string) => {
    if (running.current || needsReview || loading) return
    running.current = true; setBusy(key); setError(''); setMessage('')
    try {
      if (await action() && alive.current) { setMessage(success); focusAfter.current = key; setEditing(null); await load() }
    } catch (reason) {
      if (alive.current) {
        setError(reason instanceof Error ? reason.message : '操作未確認，請重新整理核對。')
        if (!(reason instanceof ModuleTagMutationError) || reason.needsReview) setNeedsReview(true)
      }
    } finally { running.current = false; if (alive.current) setBusy('') }
  }
  const create = (event: FormEvent) => {
    event.preventDefault()
    void perform('create', async () => { await createModuleTag(requireSupabase(), name, tags); if (alive.current) setName(''); return true }, '模組標籤已新增。')
  }
  const rename = (event: FormEvent, tag: ModuleTagUsage) => {
    event.preventDefault()
    void perform(tag.id, async () => { await renameModuleTag(requireSupabase(), tag, draft, tags); return true }, '模組標籤已重新命名，既有關聯保持不變。')
  }
  const remove = (tag: ModuleTagUsage) => void perform(tag.id, async () => {
    const current = await readModuleTag(requireSupabase(), tag.id)
    if (!current) throw new ModuleTagMutationError('標籤已刪除；請重新整理。', true)
    if (alive.current) setTags(rows => rows.map(row => row.id === current.id ? current : row))
    if (!alive.current || !window.confirm(`確定刪除「${current.name}」？\n目前關聯 ${current.usageCount} 個模組。${current.usageCount ? '刪除會移除這些模組與標籤的關聯，模組本身仍會保留。' : '不會刪除任何模組。'}\n其他管理操作仍可能改變關聯數。此操作無法撤銷。`)) return false
    await deleteModuleTag(requireSupabase(), current); return true
  }, '模組標籤已刪除；模組本身保持不變。')
  const disabled = loading || Boolean(busy) || needsReview
  const matches = tags.filter(tag => normalizeTagName(tag.name).includes(normalizeTagName(query)))
  return <section className="admin-panel admin-module-tags" aria-label="模組標籤管理" aria-busy={loading || Boolean(busy)}>
    <div className="admin-module-tags-heading"><div><h2>模組標籤<span className="admin-count">{loading ? '載入中' : tags.length}</span></h2><p>獨立管理模組使用的標籤，不影響提示詞的分類與標籤。</p></div><button type="button" className="btn-secondary" disabled={Boolean(busy) || loading} onClick={() => { setEditing(null); void load() }}>重新整理</button></div>
    <form className="admin-module-tag-create" onSubmit={create}><label htmlFor="new-module-tag" className="label">新增模組標籤</label><div><input id="new-module-tag" className="field" value={name} onChange={event => setName(event.target.value)} maxLength={40} required disabled={disabled} placeholder="標籤名稱…" autoComplete="off" /><button className="btn-primary" disabled={disabled}><Plus size={17} aria-hidden="true" />{busy === 'create' ? '新增中…' : '新增'}</button></div></form>
    <GallerySearch query={query} onQuery={setQuery} label="搜尋模組標籤" placeholder="依標籤名稱搜尋…" />
    {error && <p role="alert" className="admin-module-tag-error">{error}</p>}
    {message && <p role="status" className="admin-module-tag-message">{message}</p>}
    {needsReview && !loading && <p className="admin-module-tag-note">請先重新整理，核對目前資料後再操作。</p>}
    {loading ? <Loading label="正在載入模組標籤與關聯數" /> : <div className="admin-module-tag-list">{matches.map(tag => <div className="admin-module-tag-row" data-module-tag-id={tag.id} key={tag.id}>
      {editing?.id === tag.id ? <form className="admin-module-tag-edit" onSubmit={event => rename(event, editing)}><label className="sr-only" htmlFor={'rename-' + tag.id}>重新命名 {tag.name}</label><input autoFocus id={'rename-' + tag.id} className="field" value={draft} maxLength={40} required disabled={disabled} onChange={event => setDraft(event.target.value)} /><div><button className="btn-primary" disabled={disabled}>儲存</button><button type="button" className="btn-secondary" disabled={Boolean(busy)} onClick={() => { focusAfter.current = tag.id; setEditing(null) }}>取消</button></div></form> : <div className="admin-module-tag-identity"><h3>{tag.name}</h3><p>關聯 {tag.usageCount} 個模組</p></div>}
      {!editing || editing.id !== tag.id ? <div className="admin-row-actions"><button type="button" className="admin-icon-button" data-action="rename" aria-label={'重新命名 ' + tag.name} title="重新命名" disabled={disabled} onClick={() => { setEditing(tag); setDraft(tag.name) }}><Edit3 size={17} aria-hidden="true" /></button><button type="button" className="admin-icon-button admin-delete" aria-label={'刪除模組標籤 ' + tag.name} title="刪除" disabled={disabled} onClick={() => remove(tag)}>{busy === tag.id ? <LoaderCircle size={17} className="animate-spin" aria-hidden="true" /> : <Trash2 size={17} aria-hidden="true" />}</button></div> : null}
    </div>)}{!matches.length && <p className="admin-module-tag-empty">{query ? '找不到符合的模組標籤。' : error ? '尚無可確認的標籤資料，請重新整理。' : '尚無模組標籤，可在上方新增。'}</p>}</div>}
    <p className="admin-module-tag-note">刪除標籤會移除其模組關聯，不會刪除模組。操作前會重新確認關聯數；其他管理操作仍可能改變數量。</p>
  </section>
}
