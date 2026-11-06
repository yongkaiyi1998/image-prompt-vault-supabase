import { AdminImagePreview, AdminSections } from '../../components/AdminWorkspace'
import { ArrowLeft, ClipboardPaste, Globe2, ImagePlus, LoaderCircle, LockKeyhole, Save, Trash2, X } from 'lucide-react'
import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { SmartTagPicker } from '../../components/SmartTagPicker'
import { getPrompt, getTaxonomy } from '../../lib/data'
import { GallerySaveError, saveGalleryPrompt } from '../../lib/saveGalleryPrompt'
import { requireSupabase } from '../../lib/supabase'
import type { Category, PromptImage, PromptInput, Tag } from '../../types'

interface PendingImage { id: string; file: File; url: string }

const emptyForm: PromptInput = { title: '', content: '', description: '', category_id: null, is_published: true, tag_ids: [] }
const MAX_IMAGE_BYTES = 10 * 1024 * 1024
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif'])

export function PromptEditorPage() {
  const { id } = useParams()
  const editing = Boolean(id)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const returnQuery = searchParams.get('return')
  const returnTo = returnQuery ? `/admin?${returnQuery}` : '/admin'
  const [form, setForm] = useState<PromptInput>(emptyForm)
  const [categories, setCategories] = useState<Category[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [existingImages, setExistingImages] = useState<PromptImage[]>([])
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([])
  const [removedImageIds, setRemovedImageIds] = useState<string[]>([])
  const [newTagNames, setNewTagNames] = useState<string[]>([])
  const [hasUnconfirmedTags, setHasUnconfirmedTags] = useState(false)
  const initialForm = useRef(JSON.stringify(emptyForm))
  const pendingImagesRef = useRef<PendingImage[]>([])
  const [loaded, setLoaded] = useState(false)
  const [initialPublished, setInitialPublished] = useState(true)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const savingRef = useRef(false)
  const [recoveryRequired, setRecoveryRequired] = useState(false)
  const loadedRevision = useRef<number>()
  const [error, setError] = useState('')
  const keptImages = existingImages.filter((image) => !removedImageIds.includes(image.id))
  const totalImages = keptImages.length + pendingImages.length
  const dirty = JSON.stringify(form) !== initialForm.current || pendingImages.length > 0 || removedImageIds.length > 0 || newTagNames.length > 0 || hasUnconfirmedTags

  useEffect(() => { pendingImagesRef.current = pendingImages }, [pendingImages])
  useEffect(() => () => { pendingImagesRef.current.forEach((image) => URL.revokeObjectURL(image.url)) }, [])
  useEffect(() => {
    if (!dirty || saving) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    const guardLinks = (event: globalThis.MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
      const target = event.target
      const signOutButton = target instanceof Element ? target.closest<HTMLButtonElement>('button[title="登出"]') : null
      if (signOutButton && !window.confirm('有尚未儲存的變更，確定登出嗎？')) {
        event.preventDefault()
        event.stopPropagation()
        return
      }
      const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>('a[href]') : null
      if (!anchor || anchor.getAttribute('target') === '_blank') return
      const destination = new URL(anchor.href)
      if (destination.origin === window.location.origin && (destination.pathname !== window.location.pathname || destination.search !== window.location.search) && !window.confirm('有尚未儲存的變更，確定離開嗎？')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', guardLinks, true)
    return () => { window.removeEventListener('beforeunload', warn); document.removeEventListener('click', guardLinks, true) }
  }, [dirty, saving])

  useEffect(() => {
    const load = async () => {
      try {
        const taxonomy = await getTaxonomy()
        setCategories(taxonomy.categories)
        setTags(taxonomy.tags)
        if (id) {
          const prompt = await getPrompt(id)
          const loadedForm = { title: prompt.title, content: prompt.content, description: prompt.description ?? '', category_id: prompt.category_id, is_published: prompt.is_published, tag_ids: prompt.tags.map((tag) => tag.id) }
          setForm(loadedForm)
          initialForm.current = JSON.stringify(loadedForm)
          setInitialPublished(prompt.is_published)
          loadedRevision.current = prompt.revision
          setExistingImages(prompt.images)
        }
        setLoaded(true)
      } catch (reason) { setError(reason instanceof Error ? reason.message : '載入失敗') }
      finally { setLoading(false) }
    }
    void load()
  }, [id])

  const addFiles = (files: File[]) => {
    if (!files.length) return
    const invalid = files.find((file) => !IMAGE_TYPES.has(file.type) || file.size > MAX_IMAGE_BYTES || file.size === 0)
    if (invalid) { setError(`圖片「${invalid.name}」格式不支援或超過 10 MB。請使用 JPEG、PNG、WebP、GIF 或 AVIF。`); return }
    const available = 5 - totalImages
    if (files.length > available) { setError('每個提示詞最多可上傳 5 張圖片。'); return }
    setError('')
    setPendingImages((current) => [...current, ...files.map((file) => ({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) }))])
  }
  const fileChange = (event: ChangeEvent<HTMLInputElement>) => { addFiles(Array.from(event.target.files ?? [])); event.target.value = '' }
  const paste = (event: ClipboardEvent<HTMLFormElement>) => {
    const files = Array.from(event.clipboardData.items).filter((item) => item.kind === 'file' && item.type.startsWith('image/')).map((item) => item.getAsFile()).filter((file): file is File => file !== null)
    if (files.length) { event.preventDefault(); addFiles(files) }
  }
  const removePending = (image: PendingImage) => {
    URL.revokeObjectURL(image.url)
    setPendingImages((current) => current.filter((item) => item.id !== image.id))
  }
  const toggleRemoveExisting = (imageId: string) => setRemovedImageIds((current) => current.includes(imageId) ? current.filter((id) => id !== imageId) : [...current, imageId])

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (savingRef.current || saving || recoveryRequired || !loaded) return
    if (hasUnconfirmedTags) { setError('請先確認或取消尚未確認的新標籤。'); return }
    if (editing && initialPublished && !form.is_published && !window.confirm('設為私密後，圖庫將停止公開顯示此提示詞與圖片。既有分享連結、已下載或第三方快取的副本可能仍可存取，無法立即撤回。確定繼續嗎？')) return
    savingRef.current = true
    setSaving(true)
    setError('')
    try {
      const { warnings } = await saveGalleryPrompt(requireSupabase(), {
        id, form, expectedRevision: loadedRevision.current,
        existingImages, pendingImages, removedImageIds, newTagNames,
      })
      navigate(returnTo, { state: { flash: warnings.length
        ? '內容已儲存；部分圖片處理需要注意：' + warnings.join('、')
        : '提示詞已成功儲存。' } })
    } catch (reason) {
      if (reason instanceof GallerySaveError) {
        setRecoveryRequired(reason.recoveryRequired)
        setError(reason.message + ' 提示詞 ID：' + reason.promptId)
      } else {
        setError(reason instanceof Error ? reason.message : '儲存失敗')
      }
    } finally { savingRef.current = false; setSaving(false) }
  }

  if (loading) return <div className="grid min-h-64 place-items-center"><LoaderCircle className="animate-spin" /></div>
  if (!loaded) return <section className="mx-auto max-w-4xl px-5 py-10"><Link to={returnTo} className="btn-secondary">返回管理</Link><p role="alert" className="mt-5 rounded-2xl bg-red-50 p-4 text-sm text-red-700">{error || '無法載入編輯資料，請稍後重試。'}</p></section>
  return (
    <section className="admin-page admin-editor">
      <Link to={returnTo} className="mb-7 inline-flex items-center gap-2 text-sm text-stone-500 hover:text-ink"><ArrowLeft size={16} />返回管理</Link>
      <div className="mb-8"><h1 className="admin-title">{editing ? '編輯提示詞' : '新增提示詞'}</h1>{dirty && <p className="mt-2 text-xs text-amber-700">有尚未儲存的變更</p>}</div>
      <div className="admin-editor-workspace"><AdminSections sections={[{ id: 'prompt-basic', label: '基本資訊' }, { id: 'prompt-tags', label: '分類與標籤' }, { id: 'prompt-images', label: '預覽圖片' }, { id: 'prompt-visibility', label: '可見範圍' }]} /><form onSubmit={(event) => void submit(event)} onPaste={paste} className="admin-editor-form">
        <div id="prompt-basic" tabIndex={-1} className="admin-panel">
          <h2>基本資訊</h2><div><label className="label" htmlFor="title">標題 *</label><input id="title" className="field" required maxLength={120} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></div>
          <div className="mt-5"><label className="label" htmlFor="description">簡短介紹</label><textarea id="description" className="field min-h-24 resize-y" maxLength={300} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></div>
          <div className="mt-5"><label className="label" htmlFor="content">完整中文提示詞 *</label><textarea id="content" className="field min-h-64 resize-y font-mono leading-7" required value={form.content} onChange={(event) => setForm({ ...form, content: event.target.value })} /><p className="mt-2 text-xs text-stone-600">內容將始終以純文字顯示，不會渲染 HTML。</p></div>
        </div>
        <div id="prompt-tags" tabIndex={-1} className="admin-panel">
          <h2>分類與標籤</h2>
          <div className="mt-5"><label className="label" htmlFor="category">分類</label><select id="category" className="field" value={form.category_id ?? ''} onChange={(event) => setForm({ ...form, category_id: event.target.value || null })}><option value="">未分類</option>{categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}</select></div>
          <SmartTagPicker tags={tags} selectedIds={form.tag_ids} onSelectedIdsChange={(tag_ids) => setForm((current) => ({ ...current, tag_ids }))} newTagNames={newTagNames} onNewTagNamesChange={setNewTagNames} onUnconfirmedChange={setHasUnconfirmedTags} />
        </div>
        <div id="prompt-images" tabIndex={-1} className="admin-panel">
          <div className="flex items-center justify-between"><div><h2 className="font-display text-xl font-semibold">預覽圖片</h2><p className="mt-1 text-xs text-stone-500">最多 5 張，支援選擇或直接貼上圖片</p></div><span className="text-sm text-stone-400">{totalImages}/5</span></div>
          <div className="admin-image-grid">{existingImages.map((image, index) => <div key={image.id} className="admin-image-card" data-removing={removedImageIds.includes(image.id) || undefined}><AdminImagePreview src={image.public_url} alt={image.alt_text || form.title + ' ' + (index + 1)} /><div className="admin-image-caption"><span>{removedImageIds.includes(image.id) ? '待刪除' : '圖片 ' + (index + 1)}</span><button type="button" className="admin-icon-button" onClick={() => toggleRemoveExisting(image.id)} aria-label={removedImageIds.includes(image.id) ? '取消刪除圖片' : '標記刪除圖片'}>{removedImageIds.includes(image.id) ? <X size={17} aria-hidden="true" /> : <Trash2 size={17} aria-hidden="true" />}</button></div></div>)}{pendingImages.map(image => <div key={image.id} className="admin-image-card"><AdminImagePreview src={image.url} alt={'待上傳：' + image.file.name} /><div className="admin-image-caption"><span>待上傳</span><button type="button" className="admin-icon-button" onClick={() => removePending(image)} aria-label="移除圖片"><X size={17} aria-hidden="true" /></button></div></div>)}{totalImages < 5 && <label className="admin-image-upload"><ImagePlus size={24} aria-hidden="true" /><span>選擇圖片</span><input aria-label="選擇圖片" type="file" accept="image/jpeg,image/png,image/webp,image/gif,image/avif" multiple className="sr-only" onChange={fileChange} /></label>}</div>
          <p className="mt-3 text-xs text-stone-500">已標記的圖片會在儲存後從提示詞移除；檔案將保留待確認後清理。儲存前可取消。</p>
          <div className="mt-4 flex items-center gap-2 rounded-xl bg-stone-50 px-4 py-3 text-xs text-stone-500"><ClipboardPaste size={15} />在此頁面按 Ctrl/⌘ + V 可貼上剪貼簿圖片</div>
        </div>
        <div id="prompt-visibility" tabIndex={-1} className="admin-panel">
          <h2>可見範圍</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <button type="button" aria-pressed={form.is_published} onClick={() => setForm({ ...form, is_published: true })} className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition ${form.is_published ? 'border-jade bg-jade/5 ring-2 ring-jade/10' : 'border-stone-200 hover:border-stone-400'}`}><Globe2 className="mt-0.5 shrink-0 text-jade" size={19} /><span><span className="block font-medium">公開</span><span className="mt-1 block text-xs leading-5 text-stone-500">所有訪客均可瀏覽圖片、查看及複製提示詞。</span></span></button>
            <button type="button" aria-pressed={!form.is_published} onClick={() => setForm({ ...form, is_published: false })} className={`flex items-start gap-3 rounded-2xl border p-4 text-left transition ${!form.is_published ? 'border-ink bg-stone-50 ring-2 ring-stone-200' : 'border-stone-200 hover:border-stone-400'}`}><LockKeyhole className="mt-0.5 shrink-0" size={19} /><span><span className="block font-medium">私密</span><span className="mt-1 block text-xs leading-5 text-stone-500">僅管理員可存取，圖片儲存在私密儲存空間中。</span></span></button>
          </div>
        </div>
        {error && <div role="alert" className="break-words rounded-2xl bg-red-50 p-4 text-sm text-red-700">{error}</div>}
        <div className="admin-save-bar"><button className="btn-primary min-h-11 w-full sm:w-auto sm:min-w-36" disabled={saving || recoveryRequired || !loaded || hasUnconfirmedTags}>{saving ? <><LoaderCircle className="animate-spin" size={16} />儲存中…</> : <><Save size={16} />{form.is_published ? '儲存並公開' : '儲存為私密'}</>}</button></div>
      </form></div>
    </section>
  )
}
