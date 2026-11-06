import { AdminPromptThumbnail } from '../../components/AdminWorkspace'
import { GallerySearch } from '../../components/GallerySearch'
import { GalleryThumbnailTools } from '../../components/GalleryThumbnailTools'
import { Edit3, FolderCog, ImageOff, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { PromptPagination } from '../../components/PromptPagination'
import { SearchableFilter } from '../../components/SearchableFilter'
import { ErrorMessage, Loading } from '../../components/Status'
import { getPromptsPage, getTaxonomy } from '../../lib/data'
import { changeFilter, findTaxonomy, readPage } from '../../lib/filterParams'
import { deleteGalleryPrompt, GallerySaveError } from '../../lib/saveGalleryPrompt'
import { requireSupabase } from '../../lib/supabase'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import type { Category, Prompt, Tag } from '../../types'

const PAGE_SIZE = 12

export function AdminPage() {
  const location = useLocation()
  const flash = typeof location.state?.flash === 'string' ? location.state.flash : ''
  const [searchParams, setSearchParams] = useSearchParams()
  const [prompts, setPrompts] = useState<Prompt[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [total, setTotal] = useState(0)
  const [ready, setReady] = useState(false)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [cleanupWarning, setCleanupWarning] = useState('')
  const [retry, setRetry] = useState(0)
  const query = searchParams.get('q') ?? ''
  const categoryKey = searchParams.get('category') ?? ''
  const tagKeys = searchParams.getAll('tag')
  const tagKeyString = tagKeys.join('\u0000')
  const status = searchParams.get('status') ?? 'all'
  const sort = searchParams.get('sort') ?? 'newest'
  const page = readPage(searchParams)
  const debouncedQuery = useDebouncedValue(query)
  const selectedCategory = findTaxonomy(categories, categoryKey)
  const selectedTags = useMemo(() => tagKeyString ? tagKeyString.split('\u0000').map((key) => findTaxonomy(tags, key)).filter((tag): tag is Tag => Boolean(tag)) : [], [tags, tagKeyString])
  const tagIds = selectedTags.map((tag) => tag.id).join(',')
  const invalidFilter = Boolean((categoryKey && !selectedCategory) || (tagKeys.length && selectedTags.length !== tagKeys.length))

  useEffect(() => {
    let active = true
    getTaxonomy().then((taxonomy) => {
      if (!active) return
      setCategories(taxonomy.categories)
      setTags(taxonomy.tags)
      setReady(true)
    }).catch((reason: unknown) => {
      if (active) { setError(reason instanceof Error ? reason.message : '分類與標籤載入失敗'); setLoading(false) }
    })
    return () => { active = false }
  }, [retry])

  useEffect(() => {
    if (!ready) return
    let active = true
    if (invalidFilter) { setPrompts([]); setTotal(0); setLoading(false); return }
    setLoading(true)
    setError('')
    getPromptsPage({
      includePrivate: true,
      search: debouncedQuery,
      categoryId: selectedCategory?.id,
      tagIds: tagIds ? tagIds.split(',') : [],
      visibility: status === 'published' || status === 'private' ? status : 'all',
      sort: sort === 'oldest' || sort === 'title' ? sort : 'newest',
      page,
      pageSize: PAGE_SIZE,
    }).then((result) => {
      if (!active) return
      setPrompts(result.prompts)
      setTotal(result.total)
      if (page > 1 && page > Math.ceil(result.total / PAGE_SIZE)) {
        setSearchParams((current) => {
          const next = new URLSearchParams(current)
          next.set('page', String(Math.max(1, Math.ceil(result.total / PAGE_SIZE))))
          return next
        }, { replace: true })
      }
    }).catch((reason: unknown) => { if (active) { setPrompts([]); setTotal(0); setError(reason instanceof Error ? reason.message : '載入失敗') } })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
    // Search parameters are represented by the stable primitive values above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, invalidFilter, debouncedQuery, selectedCategory?.id, tagIds, status, sort, page, reload])

  const update = (key: string, values: string[], replace = false) => setSearchParams(changeFilter(searchParams, key, values), { replace })
  const hasFilters = Boolean(query || categoryKey || tagKeys.length || (status !== 'all' && status !== ''))
  const retryLoading = () => { setReady(false); setLoading(true); setError(''); setRetry((value) => value + 1) }
  const clearFilters = () => { const next = new URLSearchParams(searchParams); ['q', 'category', 'tag', 'status', 'page'].forEach((key) => next.delete(key)); setSearchParams(next) }
  const showLoading = loading || query !== debouncedQuery

  const remove = async (prompt: Prompt) => {
    if (!window.confirm(`確定刪除“${prompt.title}”嗎？此操作無法撤銷。`)) return
    setError('')
    setCleanupWarning('')
    try {
      const result = await deleteGalleryPrompt(requireSupabase(), prompt.id, prompt.revision)
      setCleanupWarning(result.warnings.join('、'))
      setReload((count) => count + 1)
    } catch (reason) {
      setError(reason instanceof GallerySaveError ? reason.message + ' 提示詞 ID：' + reason.promptId : '刪除未確認，請重新載入或交由維護人員核對。')
    }
  }

  return <section className="admin-page">
    {flash && <div role="status" className="mb-6 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">{flash}</div>}
    {cleanupWarning && <div role="alert" className="mb-6 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">{cleanupWarning}</div>}
    <div className="admin-heading">
      <div><h1 className="admin-title">提示詞管理</h1></div>
      <div className="flex flex-wrap gap-2"><Link to="/admin/taxonomy" className="btn-secondary"><FolderCog size={16} />分類與標籤</Link><Link to="/admin/prompts/new" className="btn-primary"><Plus size={16} />新增提示詞</Link></div>
    </div>

    <details className="admin-maintenance"><summary>圖片縮圖維護</summary><GalleryThumbnailTools /></details>
    <div className="admin-filters space-y-3">
      <GallerySearch query={query} onQuery={value => update('q', [value], true)} label="搜尋管理提示詞" placeholder="搜尋標題、提示詞內容或標籤…" />
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <SearchableFilter label="分類" options={categories} selectedIds={selectedCategory ? [selectedCategory.id] : []} onChange={(ids) => update('category', ids.map((id) => categories.find((category) => category.id === id)?.slug ?? id))} />
        <SearchableFilter label="標籤" options={tags} selectedIds={selectedTags.map((tag) => tag.id)} multiple onChange={(ids) => update('tag', ids.map((id) => tags.find((tag) => tag.id === id)?.slug ?? id))} />
        <SearchableFilter label="狀態" allowAll={false} options={[{id:'all',name:'全部狀態'},{id:'published',name:'公開'},{id:'private',name:'私密'}]} selectedIds={[status]} onChange={ids => update('status', ids)} />
        {hasFilters && <button className="col-span-2 min-h-11 px-3 text-sm text-stone-600 hover:text-vermilion sm:col-span-1" onClick={clearFilters}>清除篩選</button>}
      </div>
      {selectedTags.length > 0 && <div className="flex flex-wrap gap-2" aria-label="已選取的標籤">{selectedTags.map((tag) => <button key={tag.id} onClick={() => update('tag', selectedTags.filter((item) => item.id !== tag.id).map((item) => item.slug))} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-stone-100 px-3 py-1 text-xs text-stone-700 hover:bg-stone-200">{tag.name}<X size={13} /></button>)}</div>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-100 pt-3"><p className="text-sm text-stone-600" aria-live="polite">{showLoading ? '搜尋中…' : `共 ${total} 筆提示詞`}</p>
        <SearchableFilter label="排序" allowAll={false} options={[{id:'newest',name:'最新優先'},{id:'oldest',name:'最舊優先'},{id:'title',name:'標題排序'}]} selectedIds={[sort]} onChange={ids => update('sort', ids)} />
      </div>
    </div>

    {error && <div className="mb-6"><ErrorMessage message={error} onRetry={retryLoading} /></div>}
    {showLoading ? <Loading /> : prompts.length ? <>
      <div className="admin-list"><div className="admin-list-items">
        {prompts.map((prompt) => <div key={prompt.id} className="admin-list-row">
          <div className="admin-list-thumbnail">{prompt.images[0]?.public_url ? <AdminPromptThumbnail image={prompt.images[0]} alt={prompt.title} /> : <span className="admin-thumbnail-empty" role="img" aria-label="無參考圖片"><ImageOff size={22} aria-hidden="true" /></span>}</div>
          <div className="admin-list-identity"><div className="admin-row-copy"><h2 className="admin-row-title">{prompt.title}</h2><p className="admin-row-metadata">{prompt.category?.name ?? '未分類'} · {prompt.images.length} 張圖片</p></div> <span className={`admin-status ${prompt.is_published ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-600'}`}>{prompt.is_published ? '公開' : '私密'}</span></div>
          <div className="admin-row-actions"><Link to={`/admin/prompts/${prompt.id}/edit?return=${encodeURIComponent(searchParams.toString())}`} className="grid size-11 shrink-0 place-items-center rounded-full text-stone-600 hover:bg-stone-100 hover:text-ink" title="編輯" aria-label={`編輯 ${prompt.title}`}><Edit3 size={17} /></Link>
          <button onClick={() => void remove(prompt)} className="grid size-11 shrink-0 place-items-center rounded-full text-stone-500 hover:bg-red-50 hover:text-red-600" title="刪除" aria-label={`刪除 ${prompt.title}`}><Trash2 size={17} /></button></div>
        </div>)}
      </div></div>
      <PromptPagination page={page} pageSize={PAGE_SIZE} total={total} onPageChange={(value) => { const next = new URLSearchParams(searchParams); next.set('page', String(value)); setSearchParams(next); window.scrollTo({ top: 0, behavior: 'smooth' }) }} />
    </> : !error && <div className="rounded-3xl border border-dashed border-stone-300 py-20 text-center"><p className="font-display text-xl">{hasFilters ? '找不到符合條件的提示詞' : '還沒有提示詞'}</p>{hasFilters ? <button onClick={clearFilters} className="btn-secondary mt-5">清除篩選</button> : <Link to="/admin/prompts/new" className="btn-primary mt-5">建立第一個</Link>}</div>}
  </section>
}
