import { ImagePlus, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AdminImagePreview, AdminSections } from '../../components/AdminWorkspace'
import { SmartTagPicker } from '../../components/SmartTagPicker'
import { ErrorMessage, Loading } from '../../components/Status'
import { moduleTags, modulesApi, stageModuleImage } from '../../lib/modulesApi'
import { MODULE_TYPES, moduleTypeLabel, validateModule, type ModuleImage, type ModuleRecord } from '../../lib/moduleModel'
import { requireSupabase } from '../../lib/supabase'
import { useModuleImageRefresh } from '../../lib/useModuleImageRefresh'
import type { Tag } from '../../types'

interface Draft { name:string; description:string; module_type:string; content:string; is_published:boolean; tag_ids:string[] }
const empty:Draft={name:'',description:'',module_type:'Other',content:'',is_published:false,tag_ids:[]}
const imageMetadata=(images:ModuleImage[])=>images.map(({id,storage_bucket,storage_path,thumbnail_path,alt_text})=>({id,storage_bucket,storage_path,thumbnail_path,alt_text}))
export function ModuleEditorPage() {
 const {id}=useParams(),navigate=useNavigate(),[params]=useSearchParams()
 const [newModuleId]=useState(()=>crypto.randomUUID()),[form,setForm]=useState<Draft>(empty),[tags,setTags]=useState<Tag[]>([]),[newTags,setNewTags]=useState<string[]>([]),[unconfirmed,setUnconfirmed]=useState(false)
 const moduleId=id||newModuleId
 const [images,setImages]=useState<ModuleImage[]>([]),[pending,setPending]=useState<{id:string;file:File;url:string}[]>([])
 const [updatedAt,setUpdatedAt]=useState<string|null>(null),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 const baseline=useRef(''),pendingRef=useRef(pending),staged=useRef<ModuleImage[]>([]),historyIndex=useRef<number>(window.history.state?.idx??0),restoringHistory=useRef(false)
 const snapshot=JSON.stringify({form,images:imageMetadata(images),newTags,pending:pending.map(i=>i.id)})
 const dirty=!loading&&(snapshot!==baseline.current||unconfirmed)
 const refreshUrls=useModuleImageRefresh(async()=>{
  const {data}=await modulesApi<{data:Pick<ModuleRecord,'id'|'module_images'>}>(`admin/modules/${id}?images_only=true`)
  setImages(current=>current.map(image=>{const fresh=data.module_images.find(i=>i.id===image.id);return fresh?{...image,url:fresh.url,thumbnail_url:fresh.thumbnail_url}:image}))
 },setError,!!id&&images.length>0&&!saving&&!loading)
 useEffect(()=>{pendingRef.current=pending},[pending])
 useEffect(()=>()=>{pendingRef.current.forEach(i=>URL.revokeObjectURL(i.url))},[])
 useEffect(()=>{
  let active=true;setLoading(true);setError('')
  Promise.all([moduleTags(),id?modulesApi<{data:ModuleRecord}>(`admin/modules/${id}`):Promise.resolve(null)]).then(([v,result])=>{
   if(!active)return
   setTags(v)
   const row=result?.data, draft=row?{name:row.name,description:row.description,module_type:row.module_type,content:row.content!,is_published:row.is_published,tag_ids:row.module_tag_links.map(l=>l.tag.id)}:empty
   setForm(draft);setImages(row?.module_images||[]);setUpdatedAt(row?.updated_at||null)
   baseline.current=JSON.stringify({form:draft,images:imageMetadata(row?.module_images||[]),newTags:[],pending:[]})
  }).catch(e=>{if(active)setError(e.message)}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[id,retry])
 useEffect(()=>{
  const unload=(e:BeforeUnloadEvent)=>{if(dirty||saving){e.preventDefault();e.returnValue=''}}
  const click=(e:MouseEvent)=>{
   if(!(dirty||saving)||e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return
   const target=e.target instanceof Element?e.target:null,a=target?.closest('a'),signOut=target?.closest('button[title="登出"]')
   if((signOut||(a?.target!=='_blank'&&a?.href&&a.href!==window.location.href))&&!window.confirm('尚有未儲存的變更，確定離開？')){e.preventDefault();e.stopPropagation()}
  }
  const pop=(e:PopStateEvent)=>{
   if(restoringHistory.current){restoringHistory.current=false;e.stopImmediatePropagation();return}
   const nextIndex=e.state?.idx??0
   if((dirty||saving)&&!window.confirm('尚有未儲存的變更，確定離開？')){e.stopImmediatePropagation();restoringHistory.current=true;history.go(historyIndex.current-nextIndex)}else historyIndex.current=nextIndex
  }
  window.addEventListener('beforeunload',unload);document.addEventListener('click',click,true);window.addEventListener('popstate',pop,true)
  return()=>{window.removeEventListener('beforeunload',unload);document.removeEventListener('click',click,true);window.removeEventListener('popstate',pop,true)}
 },[dirty,saving])
 const add=(files:FileList|null)=>{
  if(!files)return
  const selected=Array.from(files)
  if(images.length+pending.length+selected.length>5){setError('最多 5 張參考圖片');return}
  if(selected.some(f=>!['image/jpeg','image/png','image/webp'].includes(f.type)||f.size>10485760)){setError('圖片限 JPEG、PNG、WebP，單張最多 10 MB');return}
  setPending(current=>[...current,...selected.map(file=>({id:crypto.randomUUID(),file,url:URL.createObjectURL(file)}))]);setError('')
 }
 const save=async(e:FormEvent)=>{
  e.preventDefault();if(saving||unconfirmed)return
  setSaving(true);setError('')
  try {
   validateModule({...form,new_tags:newTags,images:[...images,...pending]})
   // Keep successful staged uploads for retries; never silently discard orphan paths.
   for(const item of pending) if(!staged.current.some(i=>i.alt_text===`pending:${item.id}`)) {
    const image=await stageModuleImage(moduleId,item.file);staged.current.push({...image,alt_text:`pending:${item.id}`})
   }
   const uploads=staged.current.filter(i=>pending.some(p=>i.alt_text===`pending:${p.id}`)).map(i=>({...i,alt_text:''}))
   const result=await modulesApi<{data:{id:string};warnings:string[]}>(`admin/modules${id?`/${id}`:''}`,id?'PATCH':'POST',{...form,id:moduleId,updated_at:updatedAt,new_tags:newTags,images:[...images,...uploads]})
   const unused=staged.current.filter(i=>!uploads.some(u=>u.id===i.id))
   for(const image of unused){const cleanup=await requireSupabase().storage.from('module-images-private').remove([image.storage_path,image.thumbnail_path!]);if(cleanup.error)result.warnings.push(`孤兒檔案需清理 module-images-private/${image.storage_path}, ${image.thumbnail_path}`)}
   staged.current=[];baseline.current=snapshot
   navigate(`/admin/modules${params.get('return')?`?${params.get('return')}`:''}`,{state:{flash:result.warnings.length?`模組已儲存；${result.warnings.join('；')}`:'模組已儲存'}})
  }catch(e){setError(`${(e as Error).message}${staged.current.length?`；已暫存圖片，重試將重用。若離開，請檢查私密孤兒檔案：${staged.current.map(i=>`${i.storage_path}, ${i.thumbnail_path}`).join('；')}`:''}`)}finally{setSaving(false)}
 }
 const field=(key:keyof Draft,value:string|boolean)=>setForm(current=>({...current,[key]:value}))
 if(loading)return <Loading/>
 if(id&&!updatedAt)return <section className="mx-auto max-w-3xl p-6"><ErrorMessage message={error||'模組載入失敗'} onRetry={()=>setRetry(v=>v+1)}/></section>
 return <section className="admin-page admin-editor"><Link className="text-sm text-stone-500" to={`/admin/modules${params.get('return')?`?${params.get('return')}`:''}`}>← 返回模組管理</Link><h1 className="admin-title my-6">{id?'編輯模組':'新增模組'}</h1>
  <div className="admin-editor-workspace"><AdminSections sections={[{id:'module-basic',label:'基本資訊'},{id:'module-tags',label:'模組標籤'},{id:'module-images',label:'參考圖片'},{id:'module-visibility',label:'可見範圍'}]}/><form onSubmit={save} className="admin-editor-form"><fieldset disabled={saving} className="admin-editor-fieldset disabled:opacity-70">
   <div id="module-basic" tabIndex={-1} className="admin-panel space-y-5">
    <h2>基本資訊</h2><div><label htmlFor="module-name" className="label">名稱</label><input id="module-name" className="field" required maxLength={120} value={form.name} onChange={e=>field('name',e.target.value)}/></div>
    <div><label htmlFor="module-description" className="label">簡介</label><textarea id="module-description" className="field" maxLength={500} value={form.description} onChange={e=>field('description',e.target.value)}/></div>
    <div><label htmlFor="module-type" className="label">模組類型</label><select id="module-type" className="field" value={form.module_type} onChange={e=>field('module_type',e.target.value)}>{MODULE_TYPES.map(t=><option key={t} value={t}>{moduleTypeLabel(t)}</option>)}</select></div>
    <div><label htmlFor="module-content" className="label">完整內容（保留原文與換行）</label><textarea id="module-content" required maxLength={100000} className="field min-h-72 resize-y font-mono" value={form.content} onChange={e=>field('content',e.target.value)}/></div>

   </div>
   <div id="module-tags" tabIndex={-1} className="admin-panel"><h2>模組標籤</h2><SmartTagPicker tags={tags} selectedIds={form.tag_ids} onSelectedIdsChange={ids=>setForm(current=>({...current,tag_ids:ids}))} newTagNames={newTags} onNewTagNamesChange={setNewTags} onUnconfirmedChange={setUnconfirmed}/></div>
   <div id="module-images" tabIndex={-1} className="admin-panel"><h2>參考圖片（{images.length+pending.length}/5）</h2><p id="module-image-help" className="my-2 text-xs text-stone-500">JPEG、PNG、WebP，每張最多 10 MB；儲存時自動建立縮圖。</p><label className={`admin-image-upload admin-upload-wide ${images.length+pending.length>=5 ? 'cursor-not-allowed border-stone-200 bg-stone-50 text-stone-400' : 'cursor-pointer border-stone-300 text-stone-600 hover:border-vermilion hover:text-vermilion'}`}>
     <ImagePlus size={26} aria-hidden="true"/>
     <span className="text-sm font-medium">{images.length+pending.length>=5 ? '已達 5 張圖片上限' : '選擇參考圖片'}</span>
     <span className="text-xs">{images.length+pending.length>=5 ? '移除圖片後即可重新選擇' : `可一次選擇多張，還可加入 ${5-images.length-pending.length} 張`}</span>
     <input aria-label="選擇參考圖片" aria-describedby="module-image-help" className="sr-only" type="file" multiple accept="image/jpeg,image/png,image/webp" disabled={images.length+pending.length>=5} onChange={e=>{add(e.target.files);e.target.value=''}}/>
    </label>
    <div className="admin-image-grid">{images.map((image,index)=><div key={image.id} className="admin-image-card"><AdminImagePreview moduleId={moduleId} moduleImage={image} src={image.thumbnail_url||image.url} fullSrc={image.url} alt={image.alt_text||form.name+' '+(index+1)} onError={refreshUrls}/><input className="field mt-2" aria-label={`圖片 ${index+1} 替代文字`} placeholder="替代文字" maxLength={300} value={image.alt_text} onChange={e=>setImages(current=>current.map(i=>i.id===image.id?{...i,alt_text:e.target.value}:i))}/><div className="mt-2 flex flex-wrap gap-2"><button type="button" className="btn-secondary px-3" disabled={!index} onClick={()=>setImages(current=>{const next=[...current];[next[index-1],next[index]]=[next[index],next[index-1]];return next})}>前移</button><button type="button" className="btn-secondary px-3" onClick={()=>setImages(current=>current.filter(i=>i.id!==image.id))}>移除</button></div></div>)}{pending.map(image=><div key={image.id} className="admin-image-card">
     <AdminImagePreview src={image.url} alt={'待上傳：'+image.file.name}/><div className="admin-image-caption"><span>待上傳</span><button type="button" className="admin-icon-button" aria-label={'移除待上傳圖片：'+image.file.name} onClick={()=>{URL.revokeObjectURL(image.url);setPending(current=>current.filter(i=>i.id!==image.id))}}><X size={17} aria-hidden="true"/></button></div>
     <p className="mt-2 truncate text-xs text-stone-500" title={image.file.name}>{image.file.name}</p>
    </div>)}</div>
   </div>
   <div id="module-visibility" tabIndex={-1} className="admin-panel"><h2>可見範圍</h2>    <div className="admin-visibility-options"><button type="button" aria-pressed={form.is_published} onClick={()=>field('is_published',true)}><span>公開</span><small>公開模組與參考圖片，訪客可瀏覽及使用。</small></button><button type="button" aria-pressed={!form.is_published} onClick={()=>field('is_published',false)}><span>私密</span><small>未公開內容僅管理員可讀取。</small></button></div><p className="mt-3 text-xs text-stone-500">曾公開的圖片可能已被下載或快取。</p></div>
   {error&&<p role="alert" className="break-words rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
   <div className="admin-save-bar"><button disabled={unconfirmed||saving} className="btn-primary min-h-11 w-full">{saving?'儲存中…':form.is_published?'儲存並公開':'儲存為私密'}</button></div>
  </fieldset></form></div>
 </section>
}
