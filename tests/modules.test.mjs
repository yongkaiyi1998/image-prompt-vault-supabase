import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'

const require=createRequire(import.meta.url)
function load(path, dependencies={}) {
 const source=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
 const module={exports:{}}
 new Function('require','module','exports',source)(name=>dependencies[name]??require(name),module,module.exports)
 return module.exports
}
const model=load('../src/lib/moduleModel.ts')
const {createModuleRefreshGate}=load('../src/lib/moduleRefreshGate.ts')
const {handleModules}=load('../server/modules-handler.ts',{'../src/lib/moduleModel.js':model})
const id='11111111-1111-4111-8111-111111111111', imageId='22222222-2222-4222-8222-222222222222'
const oldEnv={url:process.env.VITE_SUPABASE_URL,key:process.env.VITE_SUPABASE_ANON_KEY},originalFetch=globalThis.fetch
process.env.VITE_SUPABASE_URL='https://module-tests.invalid';process.env.VITE_SUPABASE_ANON_KEY='test-anon-key'
after(()=>{globalThis.fetch=originalFetch;for(const [key,value] of [['VITE_SUPABASE_URL',oldEnv.url],['VITE_SUPABASE_ANON_KEY',oldEnv.key]]){if(value===undefined)delete process.env[key];else process.env[key]=value}})
const draft={id,name:'Module',description:'',module_type:'Pose',content:'  原文\n\ntext  ',is_published:false,tag_ids:[],new_tags:[],images:[]}
const image={id:imageId,storage_bucket:'module-images',storage_path:`${id}/${imageId}/original`,thumbnail_path:null,alt_text:'',position:0}
const row={...draft,created_at:'2026-10-22T00:00:00Z',updated_at:'2026-10-22T00:00:00Z',module_images:[],module_tag_links:[]}
let calls=[]
function mock({admin=true,auth=true,existing=null,listed=null,rpcError=false,rpcFailure='',storageError=false,storageFailure=()=>false,leaseConflict=false,releaseError=false,info={size:4,content_type:'image/jpeg'},signError=false,fileBytes=[255,216,255,0]}={}) {
 calls=[]
 const objects=new Set((existing?.module_images??[]).flatMap(i=>[`${i.storage_bucket}/${i.storage_path}`,...(i.thumbnail_path?[`${i.storage_bucket}/${i.thumbnail_path}`]:[])]))
 const locks=new Map()
 let completeRpc=()=>{}
 globalThis.fetch=async(url,options={})=>{
  const u=new URL(url),method=options.method||'GET',body=typeof options.body==='string'?JSON.parse(options.body):options.body
  calls.push({url:u,method,body,headers:options.headers})
  const json=(v,status=200,headers={})=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json',...headers}})
  if(u.pathname==='/auth/v1/user')return auth?json({id,email:'admin@example.test'}):json({message:'invalid token'},401)
  if(u.pathname==='/rest/v1/rpc/is_admin')return json(admin)
  if(u.pathname==='/rest/v1/module_write_locks') {
   if(method==='POST') {
    if(leaseConflict||locks.has(body.id))return json({code:'23505',message:'duplicate'},409)
    locks.set(body.id,body.owner);return json([])
   }
   if(releaseError)return json({message:'release unavailable'},503)
   const lockId=u.searchParams.get('id')?.slice(3),owner=u.searchParams.get('owner')?.slice(3)
   if(locks.get(lockId)!==owner)return json([])
   locks.delete(lockId);return json([{id:lockId}])
  }
  if(u.pathname==='/rest/v1/modules') {
   if(method==='DELETE'){const deleted=!!existing;existing=null;return json(deleted?[{id}]:[])}
   if(listed&&!u.searchParams.has('id'))return json(listed.map(item=>{const selected={...item};delete selected.content;return selected}),200,{'Content-Range':`0-${listed.length-1}/${listed.length}`})
   const visible=existing&&(new Headers(options.headers).get('authorization')==='Bearer verified-test-token'||existing.is_published)
   let result=visible?{...existing}:null
   const select=u.searchParams.get('select')||''
   if(result&&!select.split(',').includes('content'))delete result.content
   if(result&&select==='id,module_images(*)')result={id:result.id,module_images:result.module_images}
   return json(result?[result]:[],200,{'Content-Range':result?'0-0/1':'*/0'})
  }
  if(u.pathname==='/rest/v1/module_tags')return json([])
  if(u.pathname==='/rest/v1/rpc/save_module') {
   const commit=()=>{existing={...row,...body.p_data,updated_at:'2026-10-22T00:01:00Z',module_images:body.p_images,module_tag_links:[]}}
   if(rpcError||rpcFailure==='definite')return json({code:'40001',message:'Module changed; reload before saving'},409)
   if(rpcFailure==='ambiguous-after'||rpcFailure==='throw-after')commit()
   if(rpcFailure==='delayed')completeRpc=commit
   if(rpcFailure.startsWith('throw-'))throw new TypeError('Connection closed before RPC response')
   if(rpcFailure.startsWith('ambiguous')||rpcFailure==='delayed')return json({message:'RPC response lost'},502)
   commit();return json(id)
  }
  if(u.pathname.startsWith('/storage/')) {
   const failure=storageFailure(u,method,body)
   if(failure==='throw')throw new TypeError('Connection closed before Storage response')
   if(storageError||failure)return json({message:'storage unavailable'},typeof failure==='number'?failure:500)
   if(u.pathname.includes('/object/sign/')) {
    const bucket=u.pathname.split('/').at(-1),privileged=new Headers(options.headers).get('authorization')==='Bearer verified-test-token'
    return json(body.paths.map(path=>{
     const allowed=privileged||(existing?.is_published&&existing.module_images.some(i=>i.storage_bucket===bucket&&[i.storage_path,i.thumbnail_path].includes(path)))
     return {path,error:signError||!allowed?'not allowed':null,signedURL:signError||!allowed?null:'/object/sign/test?token=test-signed-token'}
    }))
   }
   if(u.pathname.includes('/object/info/'))return json(info)
   if(u.pathname==='/storage/v1/object/copy') {
    objects.add(`${body.destinationBucket}/${body.destinationKey}`)
    return json({Key:body.destinationKey})
   }
   if(method==='DELETE')for(const path of body.prefixes)objects.delete(`${u.pathname.split('/').at(-1)}/${path}`)
   if(method==='GET')return new Response(new Uint8Array(fileBytes),{headers:{'Content-Type':'image/jpeg'}})
   return json([])
  }
  throw new Error(`Unexpected outbound request ${method} ${u}`)
 }
 return {objects,locks,get row(){return existing},completeRpc:()=>completeRpc()}
}
function request(path='',method='GET',body,authenticated=true) {
 return new Request(`https://app.test/api/${path}`,{method,headers:{...(authenticated?{Authorization:'Bearer verified-test-token'}:{}),'Content-Type':'application/json'},...(body!==undefined?{body:JSON.stringify(body)}:{})})
}
test('validation preserves original content and rejects invalid types and limits',()=>{
 assert.equal(model.validateModule(draft).content,draft.content)
 for(const patch of [{module_type:'Unknown'},{content:' '},{name:'x'.repeat(121)},{images:Array(6).fill({})},{tag_ids:['bad']},{is_published:'true'},{new_tags:['']}])assert.throws(()=>model.validateModule({...draft,...patch}))
 assert.equal(model.MODULE_TYPES.length,8)
})
test('Chinese type labels preserve all English validation and API enum values',()=>{
 const types=['Character','Outfit','Pose','Scene','Style','Composition','Lighting','Other']
 const labels=['角色','服裝','姿勢','場景','風格','構圖','光線','其他']
 assert.deepEqual(model.MODULE_TYPES,types)
 assert.deepEqual(types.map(model.moduleTypeLabel),labels)
 assert.equal(model.moduleTypeLabel('Unexpected type'),'Unexpected type')
 for(const [index,type] of types.entries()){
  assert.equal(model.validateModule({...draft,module_type:type}).module_type,type)
  assert.throws(()=>model.validateModule({...draft,module_type:labels[index]}))
 }
})

test('public taxonomy wins over dynamic ID and ignores supplied admin token',async()=>{
 mock();const response=await handleModules(request('modules/taxonomy'));assert.equal(response.status,200)
 assert.deepEqual((await response.json()).data.types,model.MODULE_TYPES);assert.equal(calls.some(c=>c.url.pathname.includes('/auth/')),false)
})
test('public list is bounded, published-only, and omits full content',async()=>{
 mock();const response=await handleModules(request('modules?page=2&page_size=5'));assert.equal(response.status,200)
 const query=calls.find(c=>c.url.pathname==='/rest/v1/modules').url.searchParams
 assert.equal(query.get('is_published'),'eq.true');assert.equal(query.get('limit'),'5');assert.equal(query.get('offset'),'5');assert.equal(query.get('select').split(',').includes('content'),false)
})
test('public detail includes content and invalid UUID is 404',async()=>{
 mock({existing:{...row,is_published:true}});const response=await handleModules(request(`modules/${id}`));assert.equal((await response.json()).data.content,draft.content)
 assert.equal((await handleModules(request('modules/bad'))).status,404)
})
test('missing, expired, and non-admin tokens fail closed before CRUD',async()=>{
 mock();assert.equal((await handleModules(request('admin/modules','GET',undefined,false))).status,401);assert.equal(calls.length,0)
 mock({auth:false});assert.equal((await handleModules(request('admin/modules'))).status,401)
 mock({admin:false});assert.equal((await handleModules(request('admin/modules'))).status,403);assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/modules'),false)
})
test('method and pagination validation return structured errors',async()=>{
 mock();const method=await handleModules(request('modules','POST',{}));assert.equal(method.status,405);assert.equal(method.headers.get('allow'),'GET')
 for(const query of ['page=0','page_size=51','tag=invalid','type=Unknown','sort=invalid'])assert.equal((await handleModules(request(`modules?${query}`))).status,400)
})
test('create uses token-scoped atomic RPC and releases lease',async()=>{
 mock();const response=await handleModules(request('admin/modules','POST',draft));assert.equal(response.status,201);assert.match(response.headers.get('cache-control'),/no-store/)
 const rpc=calls.find(c=>c.url.pathname==='/rest/v1/rpc/save_module');assert.equal(rpc.body.p_data.content,draft.content);assert.equal(rpc.body.p_data.module_type,draft.module_type);assert.equal(rpc.body.p_expected,null)
 assert.equal(calls.filter(c=>c.url.pathname==='/rest/v1/module_write_locks'&&c.method==='DELETE').length,1)
})
test('duplicate creates and concurrent writes return 409',async()=>{
 mock({existing:row});assert.equal((await handleModules(request('admin/modules','POST',draft))).status,409)
 mock({leaseConflict:true});assert.equal((await handleModules(request('admin/modules','POST',draft))).status,409)
})
test('PATCH preserves omitted fields and rejects stale revisions',async()=>{
 mock({existing:row});assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{name:'Updated'}))).status,200)
 const rpc=calls.find(c=>c.url.pathname==='/rest/v1/rpc/save_module');assert.equal(rpc.body.p_data.content,draft.content);assert.equal(rpc.body.p_expected,row.updated_at)
 mock({existing:row});assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{updated_at:'old'}))).status,409)
})
test('delete commits database deletion before Storage and reports cleanup failure',async()=>{
 mock({existing:{...row,module_images:[image]},storageError:true});const response=await handleModules(request(`admin/modules/${id}`,'DELETE'));assert.equal(response.status,200)
 assert.match((await response.json()).warnings[0],/Orphan cleanup failed/)
 assert.ok(calls.findIndex(c=>c.url.pathname==='/rest/v1/modules'&&c.method==='DELETE')<calls.findIndex(c=>c.url.pathname.startsWith('/storage/')))
})
test('private transition copies, commits, then removes obsolete published-delivery objects',async()=>{
 const state=mock({existing:{...row,is_published:true,module_images:[image]}})
 const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}));assert.equal(response.status,200)
 const copy=calls.findIndex(c=>c.url.pathname==='/storage/v1/object/copy'),removal=calls.findIndex(c=>c.url.pathname.startsWith('/storage/')&&c.method==='DELETE'),commit=calls.findIndex(c=>c.url.pathname==='/rest/v1/rpc/save_module')
 assert.ok(copy<commit&&commit<removal)
 const rpc=calls[commit];assert.equal(rpc.body.p_images[0].storage_bucket,'module-images-private')
 assert.equal(state.objects.has(`module-images/${image.storage_path}`),false);assert.equal(state.objects.has(`module-images-private/${image.storage_path}`),true)
})
test('Storage verification failure prevents visibility commit',async()=>{
 mock({existing:{...row,is_published:true,module_images:[image]},storageError:true})
 assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}))).status,502)
 assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/rpc/save_module'),false)
})
test('foreign image paths and sixth images are rejected before Storage',async()=>{
 for(const images of [[{...image,storage_path:'another-module/file'}],Array(6).fill(image)]) {
  mock();assert.equal((await handleModules(request('admin/modules','POST',{...draft,images}))).status,400)
  assert.equal(calls.some(c=>c.url.pathname.startsWith('/storage/')),false)
 }
})
test('published and private image delivery uses expiring signed URLs with no caching',async()=>{
 for(const storage_bucket of ['module-images','module-images-private']) {
  mock({existing:{...row,is_published:storage_bucket==='module-images',module_images:[{...image,storage_bucket}]}})
  const response=await handleModules(request(`${storage_bucket==='module-images'?'modules':'admin/modules'}/${id}`))
  assert.equal(response.status,200);assert.match(response.headers.get('cache-control'),/no-store/)
  assert.match((await response.json()).data.module_images[0].url,/token=test-signed-token/)
  assert.ok(calls.filter(c=>c.url.pathname.includes('/object/sign/')).every(c=>c.body.expiresIn===60))
 }
})
test('partial thumbnail promotion failure compensates destination objects before any commit',async()=>{
 const stagedImage={...image,storage_bucket:'module-images-private',thumbnail_path:`${id}/${imageId}/thumbnail`}
 const state=mock({storageFailure:(url,method,body)=>url.pathname==='/storage/v1/object/copy'&&method==='POST'&&body.sourceKey.endsWith('/thumbnail')?409:false})
 // Simulate a destination thumbnail that predates this request. A failed copy
 // must not cause compensation to delete that pre-existing object.
 state.objects.add(`module-images/${stagedImage.thumbnail_path}`)
 const response=await handleModules(request('admin/modules','POST',{...draft,is_published:true,images:[stagedImage]}))
 assert.equal(response.status,502);assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/rpc/save_module'),false)
 const cleanup=calls.find(c=>c.method==='DELETE'&&c.url.pathname.endsWith('/module-images'));assert.ok(cleanup);assert.deepEqual(cleanup.body.prefixes,[stagedImage.storage_path])
 assert.equal(state.objects.has(`module-images/${stagedImage.thumbnail_path}`),true)
})
test('definite privatization RPC rollback preserves all published originals and compensates copies',async()=>{
 const withThumb={...image,thumbnail_path:`${id}/${imageId}/thumbnail`}
 const state=mock({existing:{...row,is_published:true,module_images:[withThumb]},rpcFailure:'definite'})
 const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}))
 assert.equal(response.status,409)
 for(const path of [withThumb.storage_path,withThumb.thumbnail_path]) {
  assert.equal(state.objects.has(`module-images/${path}`),true)
  assert.equal(state.objects.has(`module-images-private/${path}`),false)
 }
 assert.equal(state.row.is_published,true);assert.equal(state.locks.size,0)
 assert.equal(calls.some(c=>c.method==='DELETE'&&c.url.pathname.endsWith('/module-images')),false)
 assert.equal((await handleModules(request(`modules/${id}`))).status,200)
})
test('ambiguous RPC before or after commit retains both copies and prevents overlapping writes',async()=>{
 for(const rpcFailure of ['ambiguous-before','ambiguous-after','delayed','throw-before','throw-after']) {
  const state=mock({existing:{...row,is_published:true,module_images:[image]},rpcFailure})
  const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}))
  assert.equal(response.status,502)
  const body=await response.json();assert.equal(body.error.recovery_required,true);assert.equal(body.error.module_id,id);assert.match(body.error.message,/Write lock retained/)
  assert.equal(state.locks.get(id),body.error.lock_owner)
  assert.equal(state.objects.has(`module-images/${image.storage_path}`),true);assert.equal(state.objects.has(`module-images-private/${image.storage_path}`),true)
  assert.equal(calls.some(c=>c.method==='DELETE'),false)
  const before=calls.filter(c=>c.url.pathname==='/rest/v1/rpc/save_module').length
  assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{name:'Overlapping'}))).status,409)
  assert.equal(calls.filter(c=>c.url.pathname==='/rest/v1/rpc/save_module').length,before)
  // An old response can time out while its transaction is still active. Reading
  // the old revision must never be treated as proof of rollback/unlock safety.
  if(rpcFailure==='delayed'){assert.equal(state.row.is_published,true);state.completeRpc()}
  if(!['ambiguous-before','throw-before'].includes(rpcFailure))assert.equal((await handleModules(request(`modules/${id}`))).status,404)
  else assert.equal((await handleModules(request(`modules/${id}`))).status,200)
 }
})
test('post-commit cleanup failure leaves valid private references and old copies cannot be signed anonymously',async()=>{
 const state=mock({existing:{...row,is_published:true,module_images:[image]},storageFailure:(url,method)=>method==='DELETE'&&url.pathname.endsWith('/module-images')})
 const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}));assert.equal(response.status,200)
 const body=await response.json();assert.ok(body.warnings.some(message=>message.includes('Orphan cleanup failed')));assert.ok(body.warnings.some(message=>message.includes('Write lock retained')))
 assert.equal(state.row.is_published,false);assert.equal(state.row.module_images[0].storage_bucket,'module-images-private')
 assert.equal(state.objects.has(`module-images-private/${image.storage_path}`),true);assert.equal(state.objects.has(`module-images/${image.storage_path}`),true)
 const anonymous=await globalThis.fetch('https://module-tests.invalid/storage/v1/object/sign/module-images',{method:'POST',headers:{Authorization:'Bearer test-anon-key'},body:JSON.stringify({paths:[image.storage_path],expiresIn:60})})
 assert.equal((await anonymous.json())[0].signedURL,null)
})
test('metadata-only edits check existing object metadata without downloading or copying bytes',async()=>{
 const withThumb={...image,storage_bucket:'module-images-private',thumbnail_path:`${id}/${imageId}/thumbnail`}
 mock({existing:{...row,module_images:[withThumb]}})
 const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{name:'Metadata only',images:[{...withThumb,alt_text:'Alt changed'}]}));assert.equal(response.status,200)
 const storage=calls.filter(c=>c.url.pathname.startsWith('/storage/'))
 assert.equal(storage.length,2);assert.ok(storage.every(c=>c.url.pathname.startsWith('/storage/v1/object/info/')))
 const rpc=calls.find(c=>c.url.pathname==='/rest/v1/rpc/save_module');assert.equal(rpc.body.p_images[0].alt_text,'Alt changed')
})
test('missing, oversized, and MIME-invalid existing object metadata prevents saving',async()=>{
 for(const info of [{size:0,content_type:'image/jpeg'},{size:10485761,content_type:'image/jpeg'},{size:4,content_type:'text/html'},{}]) {
  mock({existing:{...row,module_images:[{...image,storage_bucket:'module-images-private'}]},info})
  assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{name:'Changed'}))).status,400)
  assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/rpc/save_module'),false)
 }
})
test('existing immutable reference cannot switch buckets or thumbnail paths in the request',async()=>{
 mock({existing:{...row,module_images:[image]}})
 assert.equal((await handleModules(request(`admin/modules/${id}`,'PATCH',{images:[{...image,storage_bucket:'module-images-private'}]}))).status,400)
 assert.equal(calls.some(c=>c.url.pathname.startsWith('/storage/')),false)
})
test('new staged images still receive full file signature validation',async()=>{
 mock({info:{size:4,content_type:'text/html'}})
 const newImage={...image,storage_bucket:'module-images-private'}
 const response=await handleModules(request('admin/modules','POST',{...draft,images:[newImage]}));assert.equal(response.status,201)
 assert.equal(calls.filter(c=>c.method==='GET'&&c.url.pathname===`/storage/v1/object/module-images-private/${image.storage_path}`).length,1)
 assert.equal(calls.some(c=>c.url.pathname.startsWith('/storage/v1/object/info/')),false)
 mock({fileBytes:[60,104,116,109,108,62]})
 assert.equal((await handleModules(request('admin/modules','POST',{...draft,images:[newImage]}))).status,400)
 assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/rpc/save_module'),false)
})
test('signing batches and deduplicates originals/thumbnails across the entire list',async()=>{
 const duplicate={...image,id:'33333333-3333-4333-8333-333333333333',position:1}
 mock({existing:{...row,is_published:true,module_images:[image,duplicate]}})
 const response=await handleModules(request('modules'));assert.equal(response.status,200)
 const body=await response.json(),signs=calls.filter(c=>c.url.pathname.includes('/object/sign/'))
 assert.equal(signs.length,1);assert.deepEqual(signs[0].body.paths,[image.storage_path]);assert.equal(signs[0].body.expiresIn,60)
 assert.equal(body.data[0].module_images[0].url,body.data[0].module_images[0].thumbnail_url)
 assert.ok(Date.parse(body.image_urls_expire_at)>Date.now());assert.ok(Date.parse(body.image_urls_expire_at)<=Date.now()+60000)
})
test('maximum 50-row, five-image page needs only two bucket signing requests',async()=>{
 const listed=Array.from({length:50},(_,index)=>{
  const moduleId=`11111111-1111-4111-8111-${String(index+1).padStart(12,'0')}`,published=index%2===0
  return {...row,id:moduleId,is_published:published,module_images:Array.from({length:5},(_,position)=>{
   const imageId=`22222222-2222-4222-8222-${String(index*5+position+1).padStart(12,'0')}`
   return {id:imageId,position,storage_bucket:published?'module-images':'module-images-private',storage_path:`${moduleId}/${imageId}/original`,thumbnail_path:`${moduleId}/${imageId}/thumbnail`,alt_text:''}
  })}
 })
 mock({listed});const response=await handleModules(request('admin/modules?page_size=50'));assert.equal(response.status,200)
 const signs=calls.filter(c=>c.url.pathname.includes('/object/sign/'))
 assert.equal(signs.length,2);assert.equal(signs.reduce((sum,c)=>sum+c.body.paths.length,0),500)
 assert.ok(signs.every(c=>new Set(c.body.paths).size===c.body.paths.length))
 assert.equal((await response.json()).data.length,50)
})
test('image-only refresh omits content and still verifies Admin authentication',async()=>{
 mock({existing:{...row,module_images:[{...image,storage_bucket:'module-images-private'}]}})
 const response=await handleModules(request(`admin/modules/${id}?images_only=true`));assert.equal(response.status,200)
 const body=await response.json();assert.deepEqual(Object.keys(body.data).sort(),['id','module_images'])
 const query=calls.find(c=>c.url.pathname==='/rest/v1/modules').url.searchParams;assert.equal(query.get('select'),'id,module_images(*)')
 mock({admin:false});assert.equal((await handleModules(request(`admin/modules/${id}?images_only=true`))).status,403)
})
test('per-object signing failures return no partial signed response',async()=>{
 mock({existing:{...row,is_published:true,module_images:[image]},signError:true})
 const response=await handleModules(request(`modules/${id}`));assert.equal(response.status,502);assert.equal((await response.json()).data,undefined)
})
test('maintenance pause blocks new mutations and leaves active locks untouched',async()=>{
 const previous=process.env.MODULE_WRITES_PAUSED
 try {
  process.env.MODULE_WRITES_PAUSED='true'
  const state=mock({existing:{...row,is_published:true},leaseConflict:true})
  for(const method of ['PATCH','DELETE'])assert.equal((await handleModules(request(`admin/modules/${id}`,method,method==='PATCH'?{name:'Changed'}:undefined))).status,503)
  assert.equal((await handleModules(request('admin/modules','POST',draft))).status,503)
  assert.equal(calls.some(c=>c.url.pathname==='/rest/v1/module_write_locks'),false);assert.equal(state.row.name,row.name)
  assert.equal((await handleModules(request(`admin/modules/${id}`))).status,200)
 } finally {if(previous===undefined)delete process.env.MODULE_WRITES_PAUSED;else process.env.MODULE_WRITES_PAUSED=previous}
})
test('lock conflicts never clear the current owner and normal release is owner-guarded',async()=>{
 mock({leaseConflict:true});assert.equal((await handleModules(request('admin/modules','POST',draft))).status,409)
 assert.equal(calls.some(c=>c.method==='DELETE'),false)
 mock();await handleModules(request('admin/modules','POST',draft))
 const acquired=calls.find(c=>c.url.pathname==='/rest/v1/module_write_locks'&&c.method==='POST'),released=calls.find(c=>c.url.pathname==='/rest/v1/module_write_locks'&&c.method==='DELETE')
 assert.equal(released.url.searchParams.get('owner'),`eq.${acquired.body.owner}`);assert.equal(released.url.searchParams.get('id'),`eq.${id}`)
})
test('failed lock release is surfaced in successful and failed responses',async()=>{
 const originalError=console.error;console.error=()=>{}
 try {
  mock({releaseError:true});const success=await handleModules(request('admin/modules','POST',draft));assert.equal(success.status,201);assert.match((await success.json()).warnings[0],/lock release unconfirmed/)
  mock({existing:row,releaseError:true});const failure=await handleModules(request('admin/modules','POST',draft));assert.equal(failure.status,409)
  const body=await failure.json();assert.equal(body.error.recovery_required,true);assert.match(body.error.message,/lock release unconfirmed/)
 } finally {console.error=originalError}
})
test('ambiguous Storage copy retains its lease and does not compensate an in-flight mutation',async()=>{
 for(const fault of [500,'throw']) {
  const state=mock({existing:{...row,is_published:true,module_images:[image]},storageFailure:(url)=>url.pathname==='/storage/v1/object/copy'?fault:false})
  const response=await handleModules(request(`admin/modules/${id}`,'PATCH',{is_published:false}));assert.equal(response.status,502)
  assert.equal((await response.json()).error.recovery_required,true);assert.equal(state.locks.size,1);assert.equal(state.objects.has(`module-images/${image.storage_path}`),true)
  assert.equal(calls.some(c=>c.method==='DELETE'||c.url.pathname==='/rest/v1/rpc/save_module'),false)
 }
})
test('refresh gate coalesces timer/focus/lazy-load errors and bounds retries',async()=>{
 let now=0,attempts=0,finish
 const gate=createModuleRefreshGate(()=>now)
 const first=gate(()=>{attempts++;return new Promise(resolve=>{finish=resolve})})
 await Promise.resolve();assert.equal(attempts,1)
 now=45000;assert.equal(gate(async()=>{attempts++}),first);assert.equal(attempts,1)
 finish();await first
 await gate(async()=>{attempts++});assert.equal(attempts,2)
 await gate(async()=>{attempts++});assert.equal(attempts,2)
 now+=5000;await assert.rejects(gate(async()=>{attempts++;throw new Error('offline')}),/offline/)
 await gate(async()=>{attempts++});assert.equal(attempts,3)
 now+=5000;await gate(async()=>{attempts++});assert.equal(attempts,4)
})
test('route files and SPA fallback preserve API URLs',()=>{
 for(const path of ['../api/modules.ts','../api/modules/[id].ts','../api/modules/taxonomy.ts','../api/admin/modules.ts','../api/admin/modules/[id].ts'])assert.ok(existsSync(new URL(path,import.meta.url)))
 const config=JSON.parse(readFileSync(new URL('../vercel.json',import.meta.url),'utf8')),spa=new RegExp(`^${config.rewrites[0].source}$`)
 for(const path of ['/api/modules','/api/modules/taxonomy',`/api/modules/${id}`,`/api/admin/modules/${id}`,'/api/taxonomy'])assert.equal(spa.test(path),false)
 assert.equal(spa.test('/admin/modules/new'),true);assert.equal(spa.test('/prompts/example'),true)
})
