import { Check, Plus, X, ImageOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import './Modules.css'
import { SearchableFilter } from '../components/SearchableFilter'
import { PromptPagination } from '../components/PromptPagination'
import { ErrorMessage, Loading } from '../components/Status'
import { GalleryMasonry } from '../components/GalleryMasonry'
import { captureModuleImage, type ModuleSnapshot } from '../lib/moduleMotion'
import { ModuleImages } from '../components/ModuleImages'
import { ModulePreview } from '../components/ModulePreview'
import { useModuleBuilder } from '../contexts/moduleBuilderContext'
import { changeFilter, readPage } from '../lib/filterParams'
import { MODULE_TYPES, moduleTypeLabel, type ModuleRecord } from '../lib/moduleModel'
import { moduleQuery, type ModuleTaxonomy } from '../lib/publicModuleApi'
import { publicModules } from '../lib/publicModules'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { useModuleImageRefresh } from '../lib/useModuleImageRefresh'

export function ModulesPage() {
  const [params, setParams] = useSearchParams()
  const [records, setRecords] = useState<ModuleRecord[]>([])
  const [taxonomy, setTaxonomy] = useState<ModuleTaxonomy>({ types: MODULE_TYPES, tags: [] })
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [taxonomyError, setTaxonomyError] = useState('')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [preview, setPreview] = useState<string | null>(null)
  const snapshot = useRef<ModuleSnapshot>()
  const initial = useRef<ModuleRecord>()
  const openPreview = (id: string) => { snapshot.current = captureModuleImage(id); initial.current = records.find(record => record.id === id); setPreview(id) }
  const { entries, toggle } = useModuleBuilder()
  const query = params.get('q') ?? ''
  const debounced = useDebouncedValue(query)
  const requestParams = moduleQuery(params)
  requestParams.set('q', debounced)
  const requestKey = requestParams.toString()
  const page = readPage(params)
  const update = (key: string, values: string[], replace = false) => setParams(changeFilter(params, key, values), { replace })
  const sequence = useRef(0)
  useEffect(() => {
    const controller = new AbortController()
    publicModules.taxonomy(controller.signal).then(result => { if (!controller.signal.aborted) { setTaxonomy(result.data); setTaxonomyError('') } }).catch(reason => {
      if (!controller.signal.aborted) setTaxonomyError(reason instanceof Error ? reason.message : '標籤載入失敗')
    })
    return () => controller.abort()
  }, [attempt])
  useEffect(() => {
    const controller = new AbortController(), version = ++sequence.current
    setLoading(true); setError(''); setRecords([]); setTotal(0)
    publicModules.list(new URLSearchParams(requestKey), controller.signal).then(result => {
      if (controller.signal.aborted || sequence.current !== version) return
      setRecords(result.data); setTotal(result.pagination.total)
      const maxPage = Math.max(1, Math.ceil(result.pagination.total / 12))
      if (readPage(new URLSearchParams(requestKey)) > maxPage) setParams(current => { const next = new URLSearchParams(current); next.set('page', String(maxPage)); return next }, { replace: true })
    }).catch(reason => {
      if (controller.signal.aborted || sequence.current !== version) return
      setRecords([]); setTotal(0); setError(reason instanceof Error ? reason.message : '模組載入失敗')
    }).finally(() => { if (!controller.signal.aborted && sequence.current === version) setLoading(false) })
    return () => { controller.abort(); sequence.current = version + 1 }
  }, [requestKey, attempt, setParams])
  const refresh = async () => {
    const version = sequence.current
    try {
      const result = await publicModules.list(new URLSearchParams(requestKey))
      if (sequence.current === version) { setRecords(result.data); setTotal(result.pagination.total); setError('') }
    } catch (reason) {
      if (sequence.current !== version) return
      setRecords([]); setTotal(0); setError(reason instanceof Error ? reason.message : '模組載入失敗')
    }
  }
  const recoverImages = useModuleImageRefresh(refresh, setError, !loading && records.some(record => record.module_images.length > 0))
  const selectedIds = new Set(entries.map(entry => entry.id))
  return <div className="module-library">
    <header className="module-library-heading"><h1>模組庫</h1><p>選取可重用的片段，組合你的提示詞。</p></header>
    <div className="module-library-tools">
      <div className="module-filter" role="group" aria-label="模組類型"><SearchableFilter label="類型" options={MODULE_TYPES.map(type => ({ id: type, name: moduleTypeLabel(type) }))} selectedIds={params.get('type') ? [params.get('type')!] : []} onChange={values => update('type', values)} /></div>
      <div className="module-filter" role="group" aria-label="模組標籤"><SearchableFilter label="標籤" multiple options={taxonomy.tags} selectedIds={params.getAll('tag')} onChange={values => update('tag', values)} /></div>
      <div className="module-filter module-sort" role="group" aria-label="排序"><SearchableFilter label="排序" allowAll={false} options={[{id:"newest",name:"最新加入"},{id:"oldest",name:"最早加入"},{id:"name",name:"名稱"}]} selectedIds={[params.get("sort") ?? "newest"]} onChange={values => update("sort", values)} /></div>
      {params.size > 0 && <button type="button" className="module-clear" onClick={() => setParams({})}>清除篩選<X size={14} aria-hidden="true" /></button>}
    </div>
    {(params.get('type') || params.getAll('tag').length > 0) && <div className="module-active-filters" aria-label="已選取的類型與標籤">
      {params.get('type') && <button type="button" className="module-chip module-chip-type" data-selected="true" aria-label={'移除類型：' + moduleTypeLabel(params.get('type')!)} onClick={() => update('type', [])}>{moduleTypeLabel(params.get('type')!)}<X size={13} aria-hidden="true" /></button>}
      {params.getAll('tag').map(id => <button type="button" key={id} className="module-chip" data-selected="true" aria-label={'移除標籤：' + (taxonomy.tags.find(tag => tag.id === id)?.name ?? '無法辨識的標籤')} onClick={() => update('tag', params.getAll('tag').filter(value => value !== id))}>{taxonomy.tags.find(tag => tag.id === id)?.name ?? '無法辨識的標籤'}<X size={13} aria-hidden="true" /></button>)}
    </div>}
    <details className="module-selection-summary"><summary>你的組合 · 已選 {entries.length} 個模組</summary><ol>{entries.map(entry => <li key={entry.id}><span>{entry.module?.name ?? (entry.error ? "模組無法載入" : "載入中…")}</span><button type="button" onClick={() => toggle(entry.id)}>移除</button></li>)}</ol><Link className="btn-primary" to={"/modules/builder?" + params}>開啟 Builder</Link></details>
    <div className="module-library-workspace">
      <section aria-label="模組搜尋結果" aria-busy={loading || query !== debounced} className="module-library-results">
        {(error || taxonomyError) && <div className="mb-5"><ErrorMessage message={error || taxonomyError} onRetry={() => setAttempt(value => value + 1)} /></div>}
        {loading || query !== debounced ? <Loading label="正在尋找模組" /> : !error && records.length === 0 ? <div className="module-empty"><h2>還沒有符合的模組</h2><p>試試其他關鍵字、類型或標籤。</p><button className="btn-secondary" onClick={() => setParams({})}>瀏覽全部模組</button></div> : <>
          <p role="status" className="module-result-count">共 {total} 個模組 · 已選 {entries.length} 個</p>
          <GalleryMasonry className="module-grid" label="模組搜尋結果清單">{records.map(record => {
            const selected = selectedIds.has(record.id)
            return <li key={record.id}><article className="module-card" data-module-id={record.id} data-images={record.module_images.length > 0 || undefined} data-selected={selected || undefined}>
              <div className={'module-card-reference' + (!record.module_images.length ? ' module-card-empty' : '')}>
                {record.module_images.length > 0 ? <ModuleImages id={record.id} images={record.module_images} thumbnail presentation="card" onRecover={recoverImages} /> : <span className="module-card-no-image"><ImageOff size={24} aria-hidden="true" /><span>無參考圖片</span></span>}
                <button type="button" className="module-reference-open" onClick={() => openPreview(record.id)} aria-label={'預覽 ' + record.name} />
                <span className="module-card-type">{moduleTypeLabel(record.module_type)}</span>
                <div className="module-card-caption" aria-hidden="true"><h2>{record.name}</h2></div>
                <button type="button" className="module-select module-card-select" aria-pressed={selected} aria-label={(selected ? '從 Builder 移除：' : '加入 Builder：') + record.name} title={selected ? '從 Builder 移除' : '加入 Builder'} onClick={() => toggle(record.id)}>{selected ? <Check size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}</button>
              </div>
              <div className="module-card-body"><div className="module-card-content">
                <h2><button type="button" className="module-card-open" onClick={() => openPreview(record.id)} aria-label={'開啟模組：' + record.name}>{record.name}</button></h2><span className="module-chip module-chip-type">{moduleTypeLabel(record.module_type)}</span>
                {record.module_tag_links.slice(0, 2).map(({ tag }) => <span key={tag.id} className="module-chip">{tag.name}</span>)}
                {!record.module_images.length && record.description && <p className="module-card-description">{record.description}</p>}
              </div>
              {!record.module_images.length && <div className="module-card-actions"><button type="button" className="module-select module-card-select" aria-pressed={selected} aria-label={(selected ? '從 Builder 移除：' : '加入 Builder：') + record.name} title={selected ? '從 Builder 移除' : '加入 Builder'} onClick={() => toggle(record.id)}>{selected ? <Check size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}</button><span className="module-no-reference">無參考圖片</span></div>}</div>
            </article></li>
          })}</GalleryMasonry>
          <PromptPagination page={page} pageSize={12} total={total} onPageChange={next => setParams(current => { const updated = new URLSearchParams(current); updated.set('page', String(next)); return updated })} />
        </>}
      </section>

    </div>
    <div className="module-builder-mobile"><span role="status">已選 <strong>{entries.length}</strong> 個模組</span><Link className="btn-primary" to={'/modules/builder?' + params}>開啟 Builder</Link></div>
    {preview && <ModulePreview key={preview} id={preview} snapshot={snapshot.current} initial={initial.current} onClose={() => { snapshot.current = undefined; initial.current = undefined; setPreview(null) }} />}
  </div>
}
