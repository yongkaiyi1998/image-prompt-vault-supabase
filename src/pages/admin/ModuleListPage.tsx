import { Edit3, Trash2, Plus, ImageOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { modulesApi, moduleTags } from '../../lib/modulesApi'
import { MODULE_TYPES, moduleTypeLabel, type ModuleRecord } from '../../lib/moduleModel'
import { ModuleImages } from '../../components/ModuleImages'
import { GallerySearch } from '../../components/GallerySearch'
import { SearchableFilter } from '../../components/SearchableFilter'
import { PromptPagination } from '../../components/PromptPagination'
import { ErrorMessage, Loading } from '../../components/Status'
import { useDebouncedValue } from '../../lib/useDebouncedValue'
import { useModuleImageRefresh } from '../../lib/useModuleImageRefresh'
import type { Tag } from '../../types'

export function ModuleListPage() {
 const [params,setParams]=useSearchParams(), location=useLocation()
 const [rows,setRows]=useState<ModuleRecord[]>([]),[tags,setTags]=useState<Tag[]>([])
 const [total,setTotal]=useState(0),[loading,setLoading]=useState(true),[error,setError]=useState(''),[message,setMessage]=useState(location.state?.flash || ''),[reload,setReload]=useState(0),[deleting,setDeleting]=useState('')
 const search=useDebouncedValue(params.toString()),page=Math.max(1,Number(params.get('page'))||1)
 const refreshVersion=useRef(0)
 useEffect(()=>{refreshVersion.current++},[search,reload,deleting])
 const refreshUrls=useModuleImageRefresh(async()=>{
  const version=refreshVersion.current
  try {
   const result=await modulesApi<{data:ModuleRecord[];pagination:{total:number}}>(`admin/modules?${search}`)
   if(version!==refreshVersion.current)return
   setRows(result.data);setTotal(result.pagination.total)
  } catch(error) { if(version===refreshVersion.current)throw error }
 },setError,!loading&&!deleting&&rows.some(row=>row.module_images.length>0))
 useEffect(()=>{let active=true;moduleTags().then(v=>{if(active)setTags(v)}).catch(e=>{if(active)setError(e.message)});return()=>{active=false}},[reload])
 useEffect(()=>{
  let active=true;setLoading(true);setError('')
  modulesApi<{data:ModuleRecord[];pagination:{total:number}}>(`admin/modules?${search}`).then(result=>{if(active){setRows(result.data);setTotal(result.pagination.total)}}).catch(e=>{if(active){setRows([]);setTotal(0);setError(e.message)}}).finally(()=>{if(active)setLoading(false)})
  return()=>{active=false}
 },[search,reload])
 const update=(key:string,values:string[])=>{const next=new URLSearchParams(params);next.delete(key);next.delete('page');values.filter(Boolean).forEach(v=>next.append(key,v));setParams(next,{replace:key==='q'})}
 const remove=async(row:ModuleRecord)=>{
  if(!window.confirm(`確定刪除「${row.name}」？此操作無法撤銷。`))return
  setDeleting(row.id);setError('');setMessage('')
  try{const result=await modulesApi<{warnings:string[]}>(`admin/modules/${row.id}`,'DELETE');setMessage(result.warnings.length?`模組已刪除。${result.warnings.join('；')}`:'模組已刪除');setReload(v=>v+1)}catch(e){setError((e as Error).message)}finally{setDeleting('')}
 }
 return <section className="admin-page">
  <div className="admin-heading"><div><h1 className="admin-title">模組管理</h1></div><div className="flex gap-2"><Link className="btn-primary" to="/admin/modules/new"><Plus size={16} aria-hidden="true"/>新增模組</Link></div></div>
  <div className="admin-filters space-y-3">
   <GallerySearch query={params.get('q')||''} label="搜尋模組" placeholder="搜尋名稱、簡介或內容…" maxLength={200} onQuery={value=>update('q',[value])}/>
   <div className="flex flex-wrap gap-2"><SearchableFilter label="類型" options={MODULE_TYPES.map(type=>({id:type,name:moduleTypeLabel(type)}))} selectedIds={params.get('type')?[params.get('type')!]:[]} onChange={ids=>update('type',ids)}/>
    <SearchableFilter label="模組標籤" options={tags} selectedIds={params.getAll('tag')} multiple onChange={ids=>update('tag',ids)}/>
    <SearchableFilter label="狀態" allowAll={false} options={[{id:'all',name:'全部狀態'},{id:'published',name:'公開'},{id:'private',name:'私密'}]} selectedIds={[params.get('visibility')||'all']} onChange={ids=>update('visibility',ids)}/>
    <SearchableFilter label="排序" allowAll={false} options={[{id:'newest',name:'最新優先'},{id:'oldest',name:'最舊優先'},{id:'name',name:'名稱排序'}]} selectedIds={[params.get('sort')||'newest']} onChange={ids=>update('sort',ids)}/>
    <button className="btn-secondary" onClick={()=>setParams({})}>清除篩選</button></div>
  </div>
  {message&&<p role="status" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm">{message}</p>}{error&&<ErrorMessage message={error} onRetry={()=>setReload(v=>v+1)}/>}
  {loading?<Loading/>:<><p className="mb-3 text-sm text-stone-500">共 {total} 筆模組</p><div className="admin-list admin-list-items">{rows.map(row=><div key={row.id} className="admin-list-row">
   <div className="admin-list-thumbnail">{row.module_images[0] ? <ModuleImages id={row.id} images={row.module_images} thumbnail presentation="card" onRecover={refreshUrls}/> : <span className="admin-thumbnail-empty" role="img" aria-label="無參考圖片"><ImageOff size={22} aria-hidden="true"/></span>}</div><div className="admin-list-identity"><div className="admin-row-copy"><h2 className="admin-row-title">{row.name}</h2><p className="admin-row-metadata">{moduleTypeLabel(row.module_type)}</p></div> <span className={`admin-status ${row.is_published?'bg-emerald-50 text-emerald-700':''}`}>{row.is_published?'公開':'私密'}</span></div>
   <div className="admin-row-actions"><Link title="編輯" aria-label={'編輯 '+row.name} className="admin-icon-button" to={`/admin/modules/${row.id}/edit?return=${encodeURIComponent(params.toString())}`}><Edit3 size={17} aria-hidden="true"/></Link><button title="刪除" aria-label={'刪除 '+row.name} disabled={!!deleting} className="admin-icon-button admin-delete" onClick={()=>void remove(row)}>{deleting===row.id?<span className="text-xs">刪除中…</span>:<Trash2 size={17} aria-hidden="true"/>}</button></div>
  </div>)}</div>{!rows.length&&<p className="py-12 text-center">找不到模組</p>}<PromptPagination page={page} pageSize={12} total={total} onPageChange={n=>{const next=new URLSearchParams(params);next.set('page',String(n));setParams(next)}}/></>}
 </section>
}
