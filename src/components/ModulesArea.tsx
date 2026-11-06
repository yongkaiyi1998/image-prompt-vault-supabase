import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { ModuleBuilderContext } from '../contexts/moduleBuilderContext'
import { moveEntry, restoreSelection, revalidateEntry, selectionJSON, SELECTION_KEY, type BuilderEntry } from '../lib/builderState'
import { PublicModuleError } from '../lib/publicModuleApi'
import { moduleMockMode, publicModules } from '../lib/publicModules'
import { useModuleImageRefresh } from '../lib/useModuleImageRefresh'

export function ModulesArea({ children }: { children: ReactNode }) {
  const { pathname } = useLocation()
  const inModules = pathname.startsWith('/modules')
  const [entries, setEntries] = useState<BuilderEntry[]>(() => {
    try { return restoreSelection(sessionStorage.getItem(SELECTION_KEY)) } catch { return [] }
  })
  const [storageError, setStorageError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [imageError, setImageError] = useState('')
  const latest = useRef(entries)
  const sequence = useRef({ version: 0 })
  latest.current = entries
  const ids = entries.map(entry => entry.id).sort().join(',')
  const stored = selectionJSON(entries)
  useEffect(() => {
    try { sessionStorage.setItem(SELECTION_KEY, stored); setStorageError(false) } catch { setStorageError(true) }
  }, [stored])
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const generation = sequence.current, version = ++generation.version
    const currentRequest = () => !signal?.aborted && version === generation.version
    setEntries(current => current.map(entry => entry.module ? entry : { ...entry, error: undefined, missing: false }))
    const outcomes = await Promise.allSettled(latest.current.map(async entry => {
      try {
        const { data } = await publicModules.detail(entry.id, signal)
        if (currentRequest()) setEntries(current => currentRequest() ? current.map(item => item.id === entry.id ? revalidateEntry(item, data) : item) : current)
      } catch (error) {
        if (!currentRequest()) return
        const missing = error instanceof PublicModuleError && error.status === 404
        setEntries(current => currentRequest() ? current.map(item => item.id === entry.id ? {
          ...item, module: missing ? undefined : item.module, missing,
          error: missing ? '模組已刪除、取消發佈或無法存取' : error instanceof Error ? error.message : '載入失敗',
        } : item) : current)
        if (!missing) throw error
      }
    }))
    if (!currentRequest()) return
    if (outcomes.some(result => result.status === 'rejected')) throw new Error('部分模組更新失敗，請重新載入；暫時編輯已保留')
    setImageError('')
  }, [])
  useEffect(() => {
    if (!inModules) return
    const controller = new AbortController()
    const generation = sequence.current
    void refresh(controller.signal).catch(error => { if (!controller.signal.aborted) setImageError(error.message) })
    return () => { controller.abort(); generation.version++ }
  }, [ids, attempt, inModules, pathname, refresh])
  const refreshImages = useModuleImageRefresh(refresh, setImageError, inModules && entries.some(entry => Boolean(entry.module)))
  const dirty = entries.some(entry => entry.edited !== undefined && entry.edited !== entry.module?.content)
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  return <ModuleBuilderContext.Provider value={{
    entries, storageError, refreshImages,
    toggle: id => setEntries(current => current.some(entry => entry.id === id) ? current.filter(entry => entry.id !== id) : [...current, { id }]),
    move: (id, direction) => setEntries(current => moveEntry(current, id, direction)),
    edit: (id, content) => setEntries(current => current.map(entry => entry.id === id ? { ...entry, edited: content, sourceChanged: entry.sourceChanged && content !== entry.module?.content } : entry)),
    reset: id => {
      const entry = latest.current.find(entry => entry.id === id)
      if (!entry?.module || entry.missing || entry.error) return
      if (entry?.sourceChanged && !window.confirm('載入最新原文將取代此模組的暫時編輯，確定繼續？')) return
      setEntries(current => current.map(entry => entry.id === id ? { ...entry, edited: undefined, sourceChanged: false } : entry))
    },
    retry: () => setAttempt(value => value + 1),
  }}>
    {inModules && moduleMockMode && <p role="status" className="bg-jade px-5 py-2 text-center text-sm text-white">開發預覽 · MODULE MOCK DATA · 非真實資料</p>}
    {inModules && storageError && <p role="status" className="px-5 py-2 text-center text-sm text-vermilion">瀏覽器無法儲存選取順序；重新整理後可能遺失選取。</p>}
    {inModules && imageError && <p role="status" className="px-5 py-2 text-center text-sm text-vermilion">{imageError}</p>}
    {children}
  </ModuleBuilderContext.Provider>
}
