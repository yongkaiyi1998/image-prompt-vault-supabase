import { thumbnailSize } from './galleryThumbnailModel'
import { requireSupabase } from './supabase'
import type { ModuleImage } from './moduleModel'
export async function modulesApi<T>(path: string, method='GET', body?: unknown): Promise<T> {
 const {data,error}=await requireSupabase().auth.getSession()
 if(error) throw error
 if(!data.session) throw new Error('請重新登入')
 const response=await fetch(`/api/${path}`,{method,headers:{Authorization:`Bearer ${data.session.access_token}`,'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'})
 const result=await response.json()
 if(!response.ok) throw new Error(result.error?.message || '模組請求失敗')
 return result as T
}
export async function moduleTags() {
 // Separate vocabulary, protected by the same server-side RLS as the API.
 const tags=[]
 for(let offset=0;;offset+=500) {
  const result=await requireSupabase().from('module_tags').select('*').order('name').order('id').range(offset,offset+499)
  if(result.error) throw result.error
  tags.push(...result.data); if(result.data.length<500) return tags
 }
}
export async function stageModuleImage(moduleId:string,file:File):Promise<ModuleImage> {
 if(!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size>10485760) throw new Error('圖片限 JPEG、PNG、WebP，單張最多 10 MB')
 const id=crypto.randomUUID(), storage_path=`${moduleId}/${id}/original`, thumbnail_path=`${moduleId}/${id}/thumbnail`
 const client=requireSupabase(), bucket=client.storage.from('module-images-private')
 const { browserThumbnailCodec }=await import('./galleryThumbnails')
 const size=await browserThumbnailCodec.dimensions(file)
 if(size.width*size.height>40000000) throw new Error('圖片解析度過大')
 const thumbnail=await browserThumbnailCodec.encode(file,thumbnailSize(size.width,size.height))
 const uploaded=await bucket.upload(storage_path,file,{contentType:file.type,cacheControl:'0'}); if(uploaded.error) throw uploaded.error
 const thumb=await bucket.upload(thumbnail_path,thumbnail,{contentType:'image/webp',cacheControl:'0'})
 if(thumb.error) {
  const cleanup=await bucket.remove([storage_path,thumbnail_path])
  throw new Error(`縮圖上傳失敗${cleanup.error?`；孤兒檔案需手動清理 module-images-private/${storage_path}, ${thumbnail_path}`:''}`)
 }
 return {id,storage_bucket:'module-images-private',storage_path,thumbnail_path,alt_text:''}
}
