import { useRef, useState } from 'react'
import type { ThumbnailSummary } from '../lib/galleryThumbnails'
import { requireSupabase } from '../lib/supabase'

export function GalleryThumbnailTools() {
  const running = useRef(false)
  const [busy, setBusy] = useState(false)
  const [summary, setSummary] = useState<ThumbnailSummary>()
  const [error, setError] = useState('')
  const run = async () => {
    if (running.current || !window.confirm('為所有現有圖片建立缺少的私密 WebP 縮圖（最長邊 960px、品質 80）。將讀取原圖並上傳縮圖；不覆寫或刪除任何檔案。請先確認縮圖 migration 已核准並套用。繼續？')) return
    running.current = true; setBusy(true); setError(''); setSummary(undefined)
    try {
      const { processGalleryThumbnails } = await import('../lib/galleryThumbnails')
      setSummary(await processGalleryThumbnails(requireSupabase(), setSummary))
    } catch { setError('無法處理縮圖；請確認管理員權限與縮圖 migration。未自動重試。') }
    finally { running.current = false; setBusy(false) }
  }
  return <div className="mb-6 rounded-2xl border bg-white p-4 text-sm">
    <button type="button" className="btn-secondary" disabled={busy} onClick={() => void run()}>{busy ? '正在建立縮圖…' : '建立／重試圖片縮圖'}</button>
    <p className="mt-2 text-xs text-stone-600">原圖完整保留；已存在且有效的縮圖會略過。處理期間請保持此頁開啟。</p>
    {error && <p role="alert" className="mt-2 text-vermilion">{error}</p>}
    {summary && <div role="status" className="mt-3 break-words">
      <p>共 {summary.total} 張 · 已建立 {summary.created} · 略過 {summary.skipped} · 失敗 {summary.failed}</p>
      <p>成功／略過圖片：原圖 {summary.originalBytes.toLocaleString()} bytes → 縮圖 {summary.thumbnailBytes.toLocaleString()} bytes</p>
      <ul>{summary.results.filter(result => result.status === 'failed').map(result => <li key={result.id}>{result.id}：{result.reason}</li>)}</ul>
    </div>}
  </div>
}