import { LoaderCircle, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import './Gallery.css'
import { PromptCard } from '../components/PromptCard'
import { GalleryMasonry } from '../components/GalleryMasonry'
import { SearchableFilter } from '../components/SearchableFilter'
import { ErrorMessage, PromptGridSkeleton } from '../components/Status'
import { getTaxonomy } from '../lib/data'
import { changeFilter, findTaxonomy } from '../lib/filterParams'
import { isSupabaseConfigured } from '../lib/supabase'
import { useDebouncedValue } from '../lib/useDebouncedValue'
import { readGalleryReturn } from '../lib/galleryNavigation'
import { useGalleryPresentation } from '../contexts/galleryPresentation'
import { useGalleryFeed } from '../lib/useGalleryFeed'
import type { Category, Prompt, Tag } from '../types'

export function HomePage() {
  const presentation = useGalleryPresentation()
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation(), navigate = useNavigate()
  const [restoration] = useState(() => readGalleryReturn(location.state))
  const restoreScroll = useRef(restoration)
  const sentinel = useRef<HTMLDivElement>(null)
  const [categories, setCategories] = useState<Category[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [ready, setReady] = useState(false)
  const [taxonomyError, setTaxonomyError] = useState('')
  const [retry, setRetry] = useState(0)
  const query = searchParams.get('q') ?? ''
  const categoryKey = searchParams.get('category') ?? ''
  const tagKeys = searchParams.getAll('tag')
  const tagKeyString = tagKeys.join('\u0000')
  const debouncedQuery = useDebouncedValue(query)
  const selectedCategory = findTaxonomy(categories, categoryKey)
  const selectedTags = useMemo(() => tagKeyString ? tagKeyString.split('\u0000').map((key) => findTaxonomy(tags, key)).filter((tag): tag is Tag => Boolean(tag)) : [], [tags, tagKeyString])
  const tagIds = selectedTags.map((tag) => tag.id).join(',')
  const invalidFilter = Boolean((categoryKey && !selectedCategory) || (tagKeys.length && selectedTags.length !== tagKeys.length))

  const filterKey = useMemo(() => {
    const next = new URLSearchParams(searchParams)
    next.delete('page')
    next.sort()
    return next.toString()
  }, [searchParams])
  const feed = useGalleryFeed({ enabled: ready && query === debouncedQuery, filterKey, search: debouncedQuery, categoryId: selectedCategory?.id, tagIds, invalid: invalidFilter, restoration })
  const { prompts, total, loadMore, revalidate } = feed
  const showLoading = isSupabaseConfigured && !taxonomyError && (!ready || query !== debouncedQuery || feed.key !== filterKey || feed.loading || (!feed.page && !feed.error && !invalidFilter))

  const { publishFeed } = presentation
  useEffect(() => {
    publishFeed({ ids: prompts.map(prompt => prompt.id), search: filterKey, pages: feed.page, total,
      hasMore: feed.hasMore, loading: feed.loadingMore || feed.restoring || showLoading,
      error: feed.appendError || feed.error, loadMore })
  }, [publishFeed, prompts, filterKey, feed.page, total, feed.hasMore, feed.loadingMore, feed.restoring, feed.appendError, feed.error, showLoading, loadMore])

  const lastReturn = useRef(presentation.returned)
  useEffect(() => {
    if (lastReturn.current === presentation.returned) return
    lastReturn.current = presentation.returned
    restoreScroll.current = presentation.returnState
    revalidate()
  }, [presentation.returned, presentation.returnState, revalidate])

  // Legacy page-button URLs retain their filters and start the new feed at batch 1.
  useEffect(() => {
    if (searchParams.has('page')) {
      const next = new URLSearchParams(searchParams)
      next.delete('page')
      setSearchParams(next, { replace: true })
    }
  }, [searchParams, setSearchParams])

  useEffect(() => {
    if (!isSupabaseConfigured) return
    let active = true
    getTaxonomy().then((taxonomy) => {
      if (!active) return
      setCategories(taxonomy.categories)
      setTags(taxonomy.tags)
      setReady(true)
    }).catch((reason: unknown) => {
      if (active) setTaxonomyError(reason instanceof Error ? reason.message : '分類與標籤載入失敗')
    })
    return () => { active = false }
  }, [retry])

  useEffect(() => {
    if (presentation.active || showLoading || feed.loadingMore || feed.restoring || feed.appendError || !feed.hasMore || !sentinel.current || typeof IntersectionObserver === 'undefined') return
    let observer: IntersectionObserver | undefined
    try {
      observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) loadMore() }, { rootMargin: '600px' })
      observer.observe(sentinel.current)
    } catch { /* The visible Load More button remains available. */ }
    return () => observer?.disconnect()
  }, [presentation.active, showLoading, feed.loadingMore, feed.restoring, feed.appendError, feed.hasMore, loadMore])

  useEffect(() => {
    const saved = restoreScroll.current
    if (!saved) return
    if (saved.search !== filterKey) { restoreScroll.current = undefined; return }
    if (showLoading || feed.restoring || feed.loadingMore || feed.error || feed.appendError || !feed.page) return
    const frame = requestAnimationFrame(() => {
      const anchor = saved.anchorId ? Array.from(document.querySelectorAll<HTMLElement>('[data-prompt-id]')).find(item => item.dataset.promptId === saved.anchorId) : undefined
      const focus = anchor?.querySelector<HTMLAnchorElement>('a') ?? document.getElementById('main-content')
      focus?.focus({ preventScroll: true })
      const top = anchor && saved.anchorOffset !== undefined ? window.scrollY + anchor.getBoundingClientRect().top - saved.anchorOffset : saved.scrollY
      window.scrollTo({ top, behavior: 'instant' })
      restoreScroll.current = undefined
    })
    return () => cancelAnimationFrame(frame)
  }, [filterKey, showLoading, feed.restoring, feed.loadingMore, feed.error, feed.appendError, feed.page, presentation.returned])

  const openPrompt = (event: MouseEvent<HTMLAnchorElement>, prompt: Prompt) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const galleryReturn = { search: filterKey, pages: feed.page, scrollY: window.scrollY, anchorId: prompt.id, anchorOffset: event.currentTarget.closest('li')?.getBoundingClientRect().top ?? 0 }
    // Save the originating entry for browser Back, and pass the same small
    // snapshot to Detail's explicit return link. No prompt data is cached.
    navigate({ pathname: '/', search: filterKey ? '?' + filterKey : '' }, { replace: true, state: { galleryReturn } })
    presentation.open(prompt.id, galleryReturn)
  }

  const update = (key: string, values: string[], replace = false) => setSearchParams(changeFilter(searchParams, key, values), { replace })
  const hasFilters = Boolean(query || categoryKey || tagKeys.length)
  const retryTaxonomy = () => { setTaxonomyError(''); setRetry(value => value + 1) }
  const clearFilters = () => { const next = new URLSearchParams(searchParams); ['q', 'category', 'tag', 'page'].forEach((key) => next.delete(key)); setSearchParams(next) }

  return (
    <div className="gallery-prototype">
      <section className="gallery-shell gallery-results" aria-labelledby="gallery-title">
        <div className="archive-toolbar">
          <div className="archive-summary"><h1 id="gallery-title">圖庫</h1><p aria-live="polite">{showLoading ? '搜尋中…' : total + ' 個靈感'}</p></div>
          <div className="archive-filter-controls">
            <SearchableFilter label="分類" options={categories} selectedIds={selectedCategory ? [selectedCategory.id] : []} onChange={ids => update('category', ids.map(id => categories.find(category => category.id === id)?.slug ?? id))} />
            <SearchableFilter label="標籤" options={tags} selectedIds={selectedTags.map(tag => tag.id)} multiple onChange={ids => update('tag', ids.map(id => tags.find(tag => tag.id === id)?.slug ?? id))} />
          </div>
          {hasFilters && <button type="button" className="archive-clear" onClick={clearFilters}>清除篩選<X size={14} aria-hidden="true" /></button>}
        </div>
        {(selectedCategory || selectedTags.length > 0) && <div className="archive-selected-chips" aria-label="分類與標籤">
          {selectedCategory && <button type="button" className="gallery-tag gallery-tag-category gallery-tag-removable" data-selected="true" aria-label={'移除分類：' + selectedCategory.name} onClick={() => update('category', [])}>{selectedCategory.name}<X size={13} aria-hidden="true" /></button>}
          {selectedTags.map(tag => <button type="button" key={tag.id} className="gallery-tag gallery-tag-removable" data-selected="true" aria-label={'移除標籤：' + tag.name} onClick={() => update('tag', selectedTags.filter(item => item.id !== tag.id).map(item => item.slug))}>{tag.name}<X size={13} aria-hidden="true" /></button>)}
        </div>}

        {!isSupabaseConfigured && <ErrorMessage message="尚未連線 Supabase。請依照 README 設定 .env.local 後重新整理頁面。" />}
        {showLoading && isSupabaseConfigured && <PromptGridSkeleton />}
        {taxonomyError && <ErrorMessage message={taxonomyError} onRetry={retryTaxonomy} />}
        {feed.error && !showLoading && <ErrorMessage message={feed.error} onRetry={loadMore} />}
        {!showLoading && !taxonomyError && !feed.error && isSupabaseConfigured && (prompts.length ? <>
          <GalleryMasonry>{prompts.map((prompt, index) => <li key={prompt.id} data-prompt-id={prompt.id} className="min-w-0"><PromptCard prompt={prompt} priority={index === 0} onOpen={event => openPrompt(event, prompt)} /></li>)}</GalleryMasonry>
          <div ref={sentinel} aria-hidden="true" className="h-px" />
          <div className="mt-8 text-center">
            {feed.appendError && <ErrorMessage message={feed.appendError} onRetry={loadMore} />}
            {feed.loadingMore && <p role="status" className="flex items-center justify-center gap-2 text-sm text-stone-600"><LoaderCircle aria-hidden="true" size={18} className="animate-spin" />正在載入更多靈感…</p>}
            {feed.hasMore && !feed.appendError && <button type="button" className="btn-secondary mt-3" disabled={feed.loadingMore || feed.restoring} onClick={loadMore}>載入更多</button>}
            {!feed.hasMore && <p role="status" className="text-sm text-stone-600">已顯示全部靈感</p>}
          </div>
        </> : <div className="rounded-3xl border border-dashed border-stone-300 py-20 text-center"><p className="font-display text-xl">暫時沒有匹配的靈感</p><p className="mt-2 text-sm text-stone-600">換個關鍵字或篩選條件試試</p>{hasFilters && <button onClick={clearFilters} className="btn-secondary mt-5">清除所有篩選</button>}</div>)}
      </section>
    </div>
  )
}
