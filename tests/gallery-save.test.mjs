import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require=createRequire(import.meta.url)
function load(path,deps={}) {const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const m={exports:{}};new Function('require','module','exports',code)(n=>deps[n]??require(n),m,m.exports);return m.exports}
const tags=load('../src/lib/tagSelection.ts'),api=load('../src/lib/saveGalleryPrompt.ts',{'./tagSelection':tags,'./galleryThumbnails':{ensureGalleryThumbnail:async()=>{}}}),taxonomy=load('../src/lib/galleryTaxonomy.ts',{'./tagSelection':tags})
const id='11111111-1111-4111-8111-111111111111',imageId='22222222-2222-4222-8222-222222222222'
const original={id:imageId,prompt_id:id,storage_bucket:'prompt-images',storage_path:id+'/legacy.jpg',alt_text:'Original',position:0,created_at:'2026-01-01'}
const file=()=>new File([new Uint8Array([255,216,255,0])],'synthetic.jpg',{type:'image/jpeg'})
// Independent sessions share a serialized metadata contract model. This is NOT
// execution of SQL/RLS; actual DB concurrency/permissions require live validation.
function fixture(){
 const state={prompt:{id,revision:1,title:'Original',content:'Original',is_published:true},images:[structuredClone(original)],tags:['old'],objects:new Set([original.storage_path]),calls:[],reject:false,lost:false,uploadLost:false}
 function client(admin=true){return {
  from(){throw Error('Standalone REST writes forbidden')},
  storage:{from(bucket){return {
   async upload(path,file,options){state.calls.push({name:'upload',path,bucket,options});assert.equal(options.upsert,false);if(!admin)return {error:{code:'42501'}};state.objects.add(path);if(state.uploadLost)throw Error('Lost upload');return {data:{path},error:null}},
   remove(){throw Error('Cleanup forbidden')},move(){throw Error('Move forbidden')},
  }}},
  async rpc(name,args){
   state.calls.push({name,args:structuredClone(args)})
   if(!admin)return {data:null,error:{code:'42501'}}
   if(state.reject)return {data:null,error:{code:'23514'}}
   if(name==='save_gallery_prompt'){
    if((state.prompt?.revision??0)!==args.p_expected)return {data:null,error:{code:'40001'}}
    if(args.p_images.length>5||args.p_images.some(i=>!state.objects.has(i.storage_path)))return {data:null,error:{code:'23514'}}
    const retained=state.images.some(i=>!args.p_images.some(n=>n.id===i.id))
    state.prompt={...args.p_data,id:args.p_id,revision:args.p_expected+1};state.tags=[...args.p_tag_ids,...args.p_new_tags.map(t=>t.name)]
    state.images=args.p_images.map((i,position)=>({...i,position,created_at:i.id===imageId?original.created_at:'new'}))
    if(state.lost)throw Error('Lost acknowledgement')
    return {data:{prompt_id:args.p_id,revision:state.prompt.revision,retained_images:retained},error:null}
   }
   if(name==='delete_gallery_prompt'){
    if(!state.prompt||state.prompt.revision!==args.p_expected)return {data:null,error:{code:'40001'}}
    const retained=state.images.length>0;state.prompt=null;state.images=[]
    if(state.lost)throw Error('Lost delete acknowledgement')
    return {data:{prompt_id:id,deleted:true,retained_images:retained},error:null}
   }
   if(name==='mutate_gallery_taxonomy'){
    if(args.p_action==='delete'){state.prompt.revision++;state.tags=[]}
    if(state.lost)throw Error('Lost taxonomy acknowledgement')
    return {data:null,error:null}
   }
   throw Error('Unexpected RPC '+name)
  },
 }}
 const input={id,expectedRevision:1,form:{title:' Private title ',content:' Private content ',description:' Private description ',category_id:null,is_published:false,tag_ids:['old']},existingImages:[structuredClone(original)],pendingImages:[],removedImageIds:[],newTagNames:['New label']}
 return {state,client,input,run:()=>api.saveGalleryPrompt(client(),input)}
}
test('rejected privatization leaves public text, tags and image references unchanged',async()=>{
 const f=fixture();f.state.reject=true;f.input.pendingImages=[{file:file()}];f.input.removedImageIds=[imageId];await assert.rejects(f.run(),e=>e instanceof api.GallerySaveError&&!e.recoveryRequired)
 assert.equal(f.state.prompt.content,'Original');assert.equal(f.state.prompt.is_published,true);assert.deepEqual(f.state.tags,['old']);assert.deepEqual(f.state.images,[original]);assert.equal(f.state.objects.size,2)
})
test('one atomic RPC commits private fields, associations and visibility together',async()=>{
 const f=fixture();await f.run();assert.equal(f.state.prompt.is_published,false);assert.equal(f.state.prompt.content,'Private content');assert.deepEqual(f.state.tags,['old','New label']);assert.equal(f.state.prompt.revision,2)
 assert.deepEqual(f.state.calls.map(c=>c.name),['save_gallery_prompt'])
})
test('two independent clients cannot both commit a stale revision',async()=>{
 const f=fixture();const results=await Promise.allSettled([api.saveGalleryPrompt(f.client(),f.input),api.saveGalleryPrompt(f.client(),f.input)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.prompt.revision,2)
})
test('lost commit acknowledgement never retries or deletes private uploads',async()=>{
 const f=fixture();f.state.lost=true;f.input.pendingImages=[{file:file()}];await assert.rejects(f.run(),e=>e.recoveryRequired&&e.promptId===id)
 assert.equal(f.state.prompt.revision,2);assert.equal(f.state.calls.filter(c=>c.name==='save_gallery_prompt').length,1);assert.equal(f.state.objects.size,2)
})
test('lost upload prevents metadata RPC, retaining uncertain bytes without cleanup',async()=>{
 const f=fixture();f.state.uploadLost=true;f.input.pendingImages=[{file:file()}];await assert.rejects(f.run(),e=>e.recoveryRequired);assert.equal(f.state.prompt.revision,1);assert.equal(f.state.calls.filter(c=>c.name==='save_gallery_prompt').length,0);assert.equal(f.state.objects.size,2)
})
test('five-image replacement is ordered, private, immutable and preserves old bytes',async()=>{
 const f=fixture();f.input.removedImageIds=[imageId];f.input.pendingImages=Array.from({length:5},()=>({file:file()}));const result=await f.run();assert.deepEqual(f.state.images.map(i=>i.position),[0,1,2,3,4]);assert.ok(f.state.objects.has(original.storage_path));assert.equal(result.warnings.length,1)
 assert.ok(f.state.calls.filter(c=>c.name==='upload').every(c=>c.bucket==='prompt-images-private'&&c.path.startsWith(id+'/')))
 f.input.pendingImages.push({file:file()});await assert.rejects(f.run(),/5/)
})
test('existing image IDs, keys and creation timestamp remain linked unchanged',async()=>{
 const f=fixture();await f.run();assert.equal(f.state.images[0].id,original.id);assert.equal(f.state.images[0].storage_path,original.storage_path);assert.equal(f.state.images[0].created_at,original.created_at)
})
test('new zero-image private prompt uses expected revision zero and generated UUID',async()=>{
 const f=fixture();f.state.prompt=null;f.state.images=[];delete f.input.id;delete f.input.expectedRevision;f.input.existingImages=[];const result=await f.run();assert.match(result.promptId,/^[a-f0-9-]{36}$/);assert.equal(f.state.prompt.revision,1);assert.equal(f.state.prompt.is_published,false)
})
test('delete uses revision CAS and retains all image files',async()=>{
 const f=fixture();await api.deleteGalleryPrompt(f.client(),id,1);assert.equal(f.state.prompt,null);assert.equal(f.state.objects.size,1);await assert.rejects(api.deleteGalleryPrompt(f.client(),id,1));assert.equal(f.state.calls.length,2)
})
test('taxonomy deletion bumps affected revision and lost responses never replay',async()=>{
 const f=fixture();await taxonomy.mutateGalleryTaxonomy(f.client(),'tags','delete','Old','old');await assert.rejects(f.run());assert.equal(f.state.prompt.revision,2)
 const g=fixture();g.state.lost=true;await assert.rejects(taxonomy.mutateGalleryTaxonomy(g.client(),'tags','delete','Old','old'));assert.equal(g.state.calls.length,1)
})
test('non-admin saves and invalid MIME/missing revision fail closed',async()=>{
 const f=fixture();await assert.rejects(api.saveGalleryPrompt(f.client(false),f.input));delete f.input.expectedRevision;await assert.rejects(f.run(),/版本/);f.input.expectedRevision=1;f.input.pendingImages=[{file:new File(['x'],'bad.svg',{type:'image/svg+xml'})}];await assert.rejects(f.run(),/格式/);assert.equal(f.state.prompt.revision,1)
})
test('forward migration preserves data, hosted Auth boundaries and exact Storage policy replacements',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261026000000_gallery_simplify.sql',import.meta.url),'utf8')
 assert.match(sql,/create role gallery_writer nologin noinherit nobypassrls/);assert.doesNotMatch(sql,/grant[^;]*on (?:schema auth|function auth\.)/i)
 assert.match(sql,/alter policy gallery_private_delivery_only/);assert.match(sql,/alter policy gallery_no_legacy_storage_insert/);assert.match(sql,/p\.is_published and i\.storage_bucket=p_bucket and i\.storage_path=p_path/)
 assert.match(sql,/current_revision<>p_expected/);assert.match(sql,/jsonb_array_length\(p_images\)>5/);assert.match(sql,/Existing image reference is immutable/);assert.match(sql,/update public\.prompt_images set alt_text/)
 assert.doesNotMatch(sql,/update storage\.buckets|drop table|drop schema|delete from storage\./i)
 assert.match(sql,/set local role gallery_protocol/);assert.match(sql,/gallery_retired_writer_update/)
})

test('transition disables legacy Storage helper evaluations without weakening restrictive guards',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261026000000_gallery_simplify.sql',import.meta.url),'utf8')
 const m6=readFileSync(new URL('../supabase/migrations/20261025010000_gallery_private_delivery.sql',import.meta.url),'utf8')
 for(const [name,command,clause] of [['gallery_manifest_upload','insert','with check'],['gallery_broker_download','select','using'],['gallery_authorized_purge','delete','using']]){
  assert.ok(m6.includes('create policy '+name+' on storage.objects for '+command+' to authenticated'))
  assert.ok(sql.includes('alter policy '+name+' on storage.objects '+clause+'(false);'))
 }
 const policies=sql.match(/(?:alter|create) policy [^;]+;/g).join(' ')
 assert.doesNotMatch(policies,/gallery_storage_permission/)
 // Permissive OR cannot bypass restrictive AND: signing requires readable stored
 // references and the permitted operation; upload requires admin/immutable path.
 assert.match(sql,/alter policy gallery_private_delivery_only on storage.objects using\([^;]*?storage\.allow_any_operation\([^;]*?and public\.gallery_image_readable\(bucket_id,name\)\)\);/)
 assert.match(sql,/create policy gallery_signed_image_read on storage.objects for select to anon,authenticated using\(/)
 assert.match(sql,/alter policy gallery_no_legacy_storage_insert on storage.objects with check\([^;]*?bucket_id='prompt-images-private' and public\.is_admin\(\)[^;]*?storage\.allow_only_operation\('object.upload'\)/)
 assert.match(sql,/alter policy gallery_no_legacy_storage_delete on storage.objects using\(bucket_id not in \('prompt-images','prompt-images-private'\)\);/)
 assert.doesNotMatch(sql,/alter policy gallery_no_legacy_storage_update/)
})

test('legacy RPC revocation runs as its owner and temporary memberships end before COMMIT',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261026000000_gallery_simplify.sql',import.meta.url),'utf8')
 const ownerStart=sql.indexOf('set local role gallery_protocol;'),ownerEnd=sql.indexOf('reset role;',ownerStart)
 const revocations=[...sql.matchAll(/^revoke all on function public\.gallery_begin[^;]+;/gm)]
 assert.equal(revocations.length,1)
 assert.ok(revocations[0].index>ownerStart&&revocations[0].index<ownerEnd)
 for(const signature of ['gallery_begin(uuid,uuid,bigint,jsonb)','gallery_commit(uuid)','gallery_operation_status(uuid)','gallery_abort(uuid)','gallery_taxonomy(uuid,text,text,uuid,text,text)','gallery_authorize_purge(text,text,boolean)','gallery_finish_purge(text,text)'])assert.ok(revocations[0][0].includes('public.'+signature))
 assert.ok(revocations[0][0].endsWith('from public,anon,authenticated;'))
 const memberships=new Set()
 for(const [,action,role] of sql.matchAll(/^(grant|revoke) (gallery_protocol|gallery_writer) (?:to|from) postgres[^;]*;/gm)){
  if(action==='grant'){assert.ok(!memberships.has(role));memberships.add(role)}else{assert.ok(memberships.delete(role))}
 }
 assert.equal(memberships.size,0)
 assert.ok(sql.indexOf('revoke gallery_protocol from postgres;')>ownerEnd)
 assert.ok(sql.indexOf('revoke gallery_writer from postgres;')<sql.lastIndexOf('commit;'))
})


test('Gallery save exposes only allowlisted error codes and never upstream error text',async()=>{
 for(const [code,recoveryRequired] of [['23514',false],['42501',false],['40001',false],['PGRST202',true]]){
  const f=fixture();let calls=0
  const client={...f.client(),rpc:async()=>{calls++;return {data:null,error:{code,message:'sensitive-message-fixture',details:'sensitive-details-fixture',hint:'sensitive-hint-fixture'}}}}
  await assert.rejects(api.saveGalleryPrompt(client,f.input),error=>{
   assert.ok(error instanceof api.GallerySaveError);assert.equal(error.code,code);assert.equal(error.recoveryRequired,recoveryRequired)
   assert.ok(error.message.includes('錯誤代碼：'+code));assert.doesNotMatch(error.message,/sensitive-/)
   assert.equal('cause' in error,false);return true
  })
  assert.equal(calls,1)
 }
})

test('Gallery unknown or malformed codes remain sanitized and never trigger replay',async()=>{
 for(const code of ['sensitive-code-fixture','23514\nsensitive-code-fixture',null,{secret:'sensitive-code-fixture'}]){
  const f=fixture();let calls=0
  const client={...f.client(),rpc:async()=>{calls++;return {data:null,error:{code,message:'sensitive-message-fixture'}}}}
  await assert.rejects(api.saveGalleryPrompt(client,f.input),error=>{
   assert.equal(error.code,undefined);assert.equal(error.recoveryRequired,true);assert.doesNotMatch(error.message,/敏感|sensitive-|錯誤代碼/);return true
  })
  assert.equal(calls,1)
 }
})
