/// <reference types="node" />
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { MODULE_TYPES, UUID, validateModule, type ModuleImage, type ModuleRecord } from '../src/lib/moduleModel.js'

class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }
const fields = 'id,name,description,module_type,is_published,created_at,updated_at,module_images(*),module_tag_links(tag:module_tags(*))'
const check = (error: { message: string; code?: string } | null) => {
 if(!error)return
 const status=error.code==='40001'||error.code==='23505'?409:error.code==='42501'?403:['23503','23514','23502','22P02'].includes(error.code||'')?400:502
 throw new HttpError(status,error.code==='40001'?error.message:status===400?'Invalid module data, image visibility, or references':'Database operation failed')
}
function integer(value: string | null, fallback: number, max: number) {
 if (value === null) return fallback
 if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw new HttpError(400, 'Invalid pagination')
 return Number(value)
}
async function recordsWithUrls<T extends { module_images: ModuleImage[] }>(client: SupabaseClient, records: T[]) {
 const urls=new Map<string,string>()
 // At most two signing requests per response, with <=500 unique paths total.
 for(const bucket of ['module-images','module-images-private'] as const) {
  const paths=[...new Set(records.flatMap(row=>row.module_images.filter(i=>i.storage_bucket===bucket).flatMap(i=>[i.storage_path,...(i.thumbnail_path?[i.thumbnail_path]:[])])))]
  if(!paths.length)continue
  const result=await client.storage.from(bucket).createSignedUrls(paths,60);check(result.error)
  for(const item of result.data ?? []) {
   if(item.error||!item.path||!item.signedUrl)throw new HttpError(502,'Unable to sign module image')
   urls.set(`${bucket}/${item.path}`,item.signedUrl)
  }
  if(paths.some(path=>!urls.has(`${bucket}/${path}`)))throw new HttpError(502,'Incomplete module image signing response')
 }
 return records.map(row=>({...row,module_images:[...row.module_images].sort((a,b)=>(a.position??0)-(b.position??0)).map(image=>({
  ...image,url:urls.get(`${image.storage_bucket}/${image.storage_path}`),thumbnail_url:urls.get(`${image.storage_bucket}/${image.thumbnail_path||image.storage_path}`),
 }))}))
}
type ModuleLease = {client: SupabaseClient; id:string; owner:string; retain?:boolean}
export async function handleModules(request: Request): Promise<Response> {
 const state: {lease?: ModuleLease}={}
 const response=await executeModules(request,state)
 const lease=state.lease
 if(lease?.retain&&response.ok) {
  const body=await response.json()
  body.warnings=[...(body.warnings??[]),`Write lock retained; offline recovery required for ${lease.id}, owner ${lease.owner}.`]
  return Response.json(body,{status:response.status,headers:response.headers})
 }
 if(lease&&!lease.retain) {
  let released=false
  try {
   const result=await lease.client.from('module_write_locks').delete().eq('id',lease.id).eq('owner',lease.owner).select('id').maybeSingle()
   released=!result.error&&!!result.data
  } catch { /* Release outcome is unknown; do not attempt an unguarded delete. */ }
  if(!released) {
   console.error('MODULE-001 write lock requires recovery',lease.id,lease.owner)
   const body=await response.json()
   const warning=`Write lock release unconfirmed; recovery required for ${lease.id}, owner ${lease.owner}. Do not clear an active lock.`
   if(body.error)body.error={...body.error,message:body.error.message+' '+warning,recovery_required:true,module_id:lease.id,lock_owner:lease.owner}
   else body.warnings=[...(body.warnings??[]),warning]
   return Response.json(body,{status:response.status,headers:response.headers})
  }
 }
 return response
}
async function executeModules(request: Request,state:{lease?: ModuleLease}): Promise<Response> {
 const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' }
 try {
  const path = new URL(request.url).pathname.replace(/\/$/, '')
  const admin = path.startsWith('/api/admin/')
  const base = admin ? '/api/admin/modules' : '/api/modules'
  if (path !== base && !path.startsWith(`${base}/`)) throw new HttpError(404,'Not found')
  const suffix = path.slice(base.length + 1)
  const method = request.method
  const allowed = admin ? (suffix ? ['GET','PATCH','DELETE'] : ['GET','POST']) : ['GET']
  if (!allowed.includes(method)) return Response.json({ error: { message: 'Method not allowed' } }, { status:405, headers:{...headers,Allow:allowed.join(', ')} })
  const url = process.env.VITE_SUPABASE_URL?.trim(), key = process.env.VITE_SUPABASE_ANON_KEY?.trim()
  if (!url || !key) throw new HttpError(503,'Service unavailable')
  const token = request.headers.get('authorization')
  const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}, ...(admin && token ? {global:{headers:{Authorization:token}}} : {})})
  if (admin) {
   if (!token?.match(/^Bearer \S+$/i)) throw new HttpError(401,'Authentication required')
   const user = await client.auth.getUser(token.slice(7)); if (user.error || !user.data.user) throw new HttpError(401,'Invalid or expired token')
   const permission = await client.rpc('is_admin'); check(permission.error); if (permission.data !== true) throw new HttpError(403,'Administrator access required')
  }
  if (suffix === 'taxonomy' && !admin) {
   const tags: unknown[] = []
   for (let offset=0;;offset+=500) {
    const result=await client.from('module_tags').select('*').order('name').order('id').range(offset,offset+499); check(result.error)
    tags.push(...result.data!); if (result.data!.length<500) break
   }
   return Response.json({data:{types:MODULE_TYPES,tags}}, {headers})
  }
  if (suffix && !UUID.test(suffix)) throw new HttpError(404,'Not found')
  let input: Record<string,unknown> = {}
  if(method==='POST' || method==='PATCH') {
   const raw=await request.text(); if(raw.length>150000) throw new HttpError(413,'Request too large')
   try {input=JSON.parse(raw)} catch {throw new HttpError(400,'Invalid JSON')}
   if(!input || typeof input!=='object' || Array.isArray(input)) throw new HttpError(400,'Expected an object')
  }
  if(method!=='GET') {
   if(process.env.MODULE_WRITES_PAUSED==='true')throw new HttpError(503,'Module writes are paused for maintenance')
   const lockId=suffix || input.id
   if(typeof lockId!=='string' || !UUID.test(lockId)) throw new HttpError(400,'A client generated UUID id is required')
   const owner=crypto.randomUUID()
   const lock=await client.from('module_write_locks').insert({id:lockId,owner})
   if(lock.error) {
    if(!/^[0-9A-Z]{5}$/.test(lock.error.code||''))state.lease={client,id:lockId,owner,retain:true}
    throw new HttpError(lock.error.code==='23505'?409:502,lock.error.code==='23505'?'Module is being saved or requires stale-lock recovery':'Unable to acquire module write lock')
   }
   state.lease={client,id:lockId,owner}
  }
  if (method === 'GET' && !suffix) {
   const params = new URL(request.url).searchParams
   const page=integer(params.get('page'),1,100000), size=integer(params.get('page_size'),12,50)
   const tags=[...new Set(params.getAll('tag'))]; if(tags.length>30 || tags.some(t=>!UUID.test(t))) throw new HttpError(400,'Invalid tags')
   const joins=tags.map((_,i)=>`,match${i}:module_tag_links!inner(tag_id)`).join('')
   let query=client.from('modules').select(fields+joins,{count:'exact'})
   tags.forEach((tag,i)=>{query=query.eq(`match${i}.tag_id`,tag)})
   if(!admin || params.get('visibility')==='published') query=query.eq('is_published',true)
   else if(params.get('visibility')==='private') query=query.eq('is_published',false)
   else if(params.has('visibility') && params.get('visibility')!=='all') throw new HttpError(400,'Invalid visibility')
   const type=params.get('type'); if(type) {if(!MODULE_TYPES.includes(type as typeof MODULE_TYPES[number])) throw new HttpError(400,'Invalid type'); query=query.eq('module_type',type)}
   const search=params.get('q') ?? ''; if(search.length>200) throw new HttpError(400,'Search is too long')
   if(search.trim()) {const pattern='"*'+search.trim().replace(/\\/g,'\\\\').replace(/"/g,'\\"').replace(/[%_*]/g,'\\$&')+'*"'; query=query.or(`name.ilike.${pattern},description.ilike.${pattern},content.ilike.${pattern}`)}
   const sort=params.get('sort') ?? 'newest'; if(!['newest','oldest','name'].includes(sort)) throw new HttpError(400,'Invalid sort')
   query=query.order(sort==='name'?'name':'created_at',{ascending:sort!=='newest'}).order('id')
   const result=await query.range((page-1)*size,page*size-1).returns<ModuleRecord[]>(); check(result.error)
   const image_urls_expire_at=new Date(Date.now()+60000).toISOString()
   const signed=await recordsWithUrls(client,result.data ?? [])
   const data=signed.map(row=>Object.fromEntries(Object.entries(row).filter(([k])=>!k.startsWith('match'))))
   return Response.json({data,pagination:{page,page_size:size,total:result.count ?? 0},image_urls_expire_at}, {headers})
  }
  const imagesOnly=request.method==='GET'&&new URL(request.url).searchParams.get('images_only')==='true'
  const existing = suffix ? await client.from('modules').select(imagesOnly?'id,module_images(*)':fields+',content').eq('id',suffix).returns<ModuleRecord[]>().maybeSingle() : null
  if(existing) {check(existing.error); if(!existing.data) throw new HttpError(404,'Module not found')}
  if(method==='GET') {
   const image_urls_expire_at=new Date(Date.now()+60000).toISOString()
   return Response.json({data:(await recordsWithUrls(client,[existing!.data]))[0],image_urls_expire_at},{headers})
  }
  const warnings: string[]=[]
  const remove = async (image: ModuleImage,paths=[image.storage_path,...(image.thumbnail_path?[image.thumbnail_path]:[])]) => {
   try {
    const result=await client.storage.from(image.storage_bucket).remove(paths)
    if(!result.error)return
    const status=Number(result.error.status||result.error.statusCode)
    if(!status||status>=500)state.lease!.retain=true
   } catch {state.lease!.retain=true}
   warnings.push(`Orphan cleanup failed: ${paths.map(path=>`${image.storage_bucket}/${path}`).join(', ')}`)
  }
  if(method==='DELETE') {
   const result=await client.from('modules').delete().eq('id',suffix).eq('updated_at',existing!.data.updated_at).select('id').maybeSingle()
   if(result.error&&!/^[0-9A-Z]{5}$/.test(result.error.code||''))state.lease!.retain=true
   check(result.error)
   if(!result.data) throw new HttpError(409,'Module changed; reload before deleting')
   for(const image of existing!.data.module_images) await remove(image)
   return Response.json({data:{id:suffix},warnings},{headers})
  }
  let body: Record<string,unknown> = input
  if(method==='PATCH') body={...existing!.data,tag_ids:existing!.data.module_tag_links.map((l: {tag:{id:string}})=>l.tag.id),new_tags:[],images:existing!.data.module_images,...body}
  try {validateModule(body)} catch(e) {throw new HttpError(400,(e as Error).message)}
  const id=suffix || body.id
  if(typeof id!=='string' || !UUID.test(id)) throw new HttpError(400,'A client generated UUID id is required')
  if(!suffix) {const result=await client.from('modules').select('id').eq('id',id).maybeSingle();check(result.error);if(result.data) throw new HttpError(409,'Module already exists')}
  if(suffix && body.updated_at!==existing!.data.updated_at) throw new HttpError(409,'Module changed; reload before saving')
  const desired=(body.images as ModuleImage[]).map((image,i)=>{
   if(!image || !UUID.test(image.id) || image.storage_path!==`${id}/${image.id}/original` || (image.thumbnail_path!==null && image.thumbnail_path!==`${id}/${image.id}/thumbnail`) || !['module-images','module-images-private'].includes(image.storage_bucket) || typeof image.alt_text!=='string' || image.alt_text.length>300) throw new HttpError(400,'Invalid image reference')
   const previous=existing?.data.module_images.find(item=>item.id===image.id)
   if(previous&&(previous.storage_bucket!==image.storage_bucket||previous.storage_path!==image.storage_path||previous.thumbnail_path!==image.thumbnail_path))throw new HttpError(400,'Existing image references are immutable; use a new image ID')
   return {...image,position:i}
  })
  if(new Set(desired.map(i=>i.id)).size!==desired.length) throw new HttpError(400,'Duplicate images')
  const target=body.is_published?'module-images':'module-images-private'
  const copied: ModuleImage[]=[]
  const copiedPaths=new Map<string,Set<string>>()
  const trackCopy=(image:ModuleImage,path:string)=>{
   if(!copied.some(i=>i.id===image.id))copied.push({...image,storage_bucket:target})
   if(!copiedPaths.has(image.id))copiedPaths.set(image.id,new Set())
   copiedPaths.get(image.id)!.add(path)
  }
  let databaseAttempted=false, definiteDatabaseFailure=false
  const verifyMetadata=async(image:ModuleImage,path:string)=>{
   const result=await client.storage.from(image.storage_bucket).info(path)
   if(result.error)throw new HttpError(502,'Unable to verify existing module image metadata')
   const {size,contentType}=result.data
   if(typeof size!=='number'||!Number.isFinite(size)||size<=0||size>10485760||!['image/jpeg','image/png','image/webp'].includes(contentType||''))throw new HttpError(400,'Invalid image type or size')
  }
  // Copy first; commit metadata atomically; clean obsolete objects afterward.
  try {
   for(const image of desired) {
    const known=existing?.data.module_images.some(item=>item.id===image.id)
    for(const objectPath of [image.storage_path,...(image.thumbnail_path?[image.thumbnail_path]:[])]) {
     if(known)await verifyMetadata(image,objectPath)
     else {
      const downloaded=await client.storage.from(image.storage_bucket).download(objectPath); if(downloaded.error) throw new HttpError(400,'Image upload missing or unreadable')
      const blob=downloaded.data!; if(!['image/jpeg','image/png','image/webp'].includes(blob.type) || blob.size>10485760) throw new HttpError(400,'Invalid image type or size')
      const bytes=new Uint8Array(await blob.slice(0,12).arrayBuffer())
      const valid=blob.type==='image/jpeg'?bytes[0]===255 && bytes[1]===216 && bytes[2]===255:blob.type==='image/png'?bytes.slice(0,8).join(',')==='137,80,78,71,13,10,26,10':String.fromCharCode(...bytes.slice(0,4))==='RIFF' && String.fromCharCode(...bytes.slice(8,12))==='WEBP'
      if(!valid) throw new HttpError(400,'Image signature does not match its MIME type')
     }
     if(image.storage_bucket!==target) {
      const transfer=await client.storage.from(image.storage_bucket).copy(objectPath,objectPath,{destinationBucket:target}).catch(error=>{
       state.lease!.retain=true;trackCopy(image,objectPath);throw error
      })
      if(transfer.error) {
       // A timed-out copy may still be running. Leave its lease and both source
       // and possible destination alone until an operator can drain the writer.
       const status=Number(transfer.error.status||transfer.error.statusCode)
       if(!status||status>=500) {
        state.lease!.retain=true
        trackCopy(image,objectPath)
       }
       check(transfer.error)
      }
      trackCopy(image,objectPath)
     }
    }
   }
   // Both buckets are private. The committed metadata gates anonymous signing;
   // old published-delivery objects become inaccessible without deleting first.
   databaseAttempted=true
   const result=await client.rpc('save_module',{p_id:id,p_data:{name:body.name,description:body.description,module_type:body.module_type,content:body.content,is_published:body.is_published},p_tags:body.tag_ids,p_new_tags:body.new_tags,p_images:desired.map(i=>({...i,storage_bucket:target})),p_expected:existing?.data.updated_at ?? null})
   definiteDatabaseFailure=!!result.error&&/^[0-9A-Z]{5}$/.test(result.error.code||'')
   check(result.error)
  } catch(e) {
   if(databaseAttempted&&!definiteDatabaseFailure)state.lease!.retain=true
   // Definite rollback: remove only newly copied destinations; source references
   // have never been touched. Unknown outcome: retain every copy and the lease.
   if(!state.lease!.retain)for(const image of copied) await remove(image,[...copiedPaths.get(image.id)!])
   else if(copied.length)warnings.push('Retained copies require reconciliation: '+copied.flatMap(i=>[...copiedPaths.get(i.id)!].map(path=>`${i.storage_bucket}/${path}`)).join('; '))
   const message=(e as Error).message+(warnings.length?' '+warnings.join('; '):'')
   throw new HttpError(e instanceof HttpError?e.status:502,message+' Storage changes may require reconciliation; reload before retrying.')
  }
  const obsolete=[...(existing?.data.module_images ?? []),...desired,...copied].filter((image,index,all)=>all.findIndex(i=>i.storage_bucket===image.storage_bucket&&i.id===image.id)===index)
  for(const image of obsolete) if(!desired.some(i=>i.id===image.id && target===image.storage_bucket)) await remove(image)
  return Response.json({data:{id},warnings},{status:method==='POST'?201:200,headers})
 } catch(e) {
  const recovery=state.lease?.retain?{recovery_required:true,module_id:state.lease.id,lock_owner:state.lease.owner}:{}
  const message=(e instanceof HttpError?e.message:'Unable to process modules request')+(state.lease?.retain?' Write lock retained: operation outcome is unknown. Do not retry until offline recovery.':'')
  return Response.json({error:{message,...recovery}},{status:e instanceof HttpError?e.status:500,headers})
 }
}
