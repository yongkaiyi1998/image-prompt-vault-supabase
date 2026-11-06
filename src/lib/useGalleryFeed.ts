import { useCallback, useEffect, useRef, useState } from 'react'
import { getPromptsPage } from './data'
import type { GalleryReturn } from './galleryNavigation'
import type { Prompt } from '../types'

interface Options {
  enabled: boolean
  filterKey: string
  search: string
  categoryId?: string
  tagIds: string
  invalid: boolean
  restoration?: GalleryReturn
}
const PAGE_SIZE = 12
const emptyFeed = (key: string) => ({
  key, prompts: [] as Prompt[], total: 0, page: 0, hasMore: false,
  loading: true, loadingMore: false, error: '', appendError: '', restoring: false,
})

export function useGalleryFeed({ enabled, filterKey, search, categoryId, tagIds, invalid, restoration }: Options) {
  const [feed, setFeed] = useState(() => emptyFeed(filterKey))
  const request = useRef<{ key: string; load: () => Promise<void>; revalidate: () => Promise<void> }>()
  const restore = useRef(restoration)

  useEffect(() => {
    let active = true, busy = false, page = 0, hasMore = true, refreshQueued = false, refreshFailed = false
    let prompts: Prompt[] = []
    setFeed({ ...emptyFeed(filterKey), loading: enabled && !invalid })
    if (!enabled || invalid) return
    const target = restore.current?.search === filterKey ? restore.current.pages : 1
    restore.current = undefined

    const revalidate = async (): Promise<void> => {
      if (!active) return
      if (busy) { refreshQueued = true; return }
      busy = true; refreshQueued = false; refreshFailed = false
      setFeed(current => ({ ...current, restoring: true, appendError: '' }))
      try {
        const refreshed: Prompt[] = [], seen = new Set<string>()
        let total = 0, reached = 0, more = true
        for (let batch = 1; batch <= Math.max(1, page) && more; batch++) {
          const result = await getPromptsPage({ search, categoryId, tagIds: tagIds ? tagIds.split(',') : [], page: batch, pageSize: PAGE_SIZE })
          if (!active) return
          for (const prompt of result.prompts) if (!seen.has(prompt.id)) { seen.add(prompt.id); refreshed.push(prompt) }
          total = result.total; reached = batch
          more = result.prompts.length === PAGE_SIZE && batch * PAGE_SIZE < total
        }
        prompts = refreshed; page = reached; hasMore = more
        setFeed({ key: filterKey, prompts, total, page, hasMore, loading: false, loadingMore: false, error: '', appendError: '', restoring: false })
      } catch (reason: unknown) {
        refreshFailed = true
        if (active) setFeed(current => ({ ...current, restoring: false, appendError: reason instanceof Error ? reason.message : '重新載入失敗' }))
      } finally { busy = false; if (active && refreshQueued) void revalidate() }
    }
    const load = async (): Promise<void> => {
      if (refreshFailed) { await revalidate(); return }
      // Synchronous guard covers observer callbacks and rapid manual clicks.
      if (!active || busy || !hasMore) return
      busy = true
      setFeed(current => ({ ...current, loading: page === 0, loadingMore: page > 0, error: '', appendError: '' }))
      let succeeded = false
      try {
        const result = await getPromptsPage({ search, categoryId, tagIds: tagIds ? tagIds.split(',') : [], page: page + 1, pageSize: PAGE_SIZE })
        if (!active) return
        page += 1
        const seen = new Set(prompts.map(prompt => prompt.id))
        prompts = [...prompts, ...result.prompts.filter(prompt => {
          if (seen.has(prompt.id)) return false
          seen.add(prompt.id)
          return true
        })]
        hasMore = result.prompts.length === PAGE_SIZE && page * PAGE_SIZE < result.total
        setFeed({ key: filterKey, prompts, total: result.total, page, hasMore, loading: false, loadingMore: false, error: '', appendError: '', restoring: page < target && hasMore })
        succeeded = true
      } catch (reason: unknown) {
        if (!active) return
        const message = reason instanceof Error ? reason.message : '內容載入失敗'
        setFeed(current => ({ ...current, loading: false, loadingMore: false, restoring: false, error: page === 0 ? message : '', appendError: page > 0 ? message : '' }))
      } finally { busy = false }
      // Return navigation revalidates one bounded batch at a time. Failures stop
      // here until explicit retry; stale generations never start another batch.
      if (active && refreshQueued) void revalidate()
      else if (active && succeeded && page < target && hasMore) void load()
    }
    const current = { key: filterKey, load, revalidate }
    request.current = current
    void load()
    return () => { active = false; if (request.current === current) request.current = undefined }
  }, [enabled, filterKey, search, categoryId, tagIds, invalid])

  const loadMore = useCallback(() => {
    if (enabled && request.current?.key === filterKey) void request.current.load()
  }, [enabled, filterKey])
  const revalidate = useCallback(() => {
    if (enabled && request.current?.key === filterKey) void request.current.revalidate()
  }, [enabled, filterKey])
  return { ...feed, loadMore, revalidate }
}
