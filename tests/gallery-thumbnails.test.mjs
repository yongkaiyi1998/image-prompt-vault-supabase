import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createRequire} from 'node:module'
import ts from 'typescript'
const require=createRequire(import.meta.url)
function load(path,deps={}){const code=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const m={exports:{}};new Function('require','module','exports',code)(name=>deps[name]??require(name),m,m.exports);return m.exports}
const model=load('../src/lib/galleryThumbnailModel.ts'),api=load('../src/lib/galleryThumbnails.ts',{'./galleryThumbnailModel':model})
const id='22222222-2222-4222-8222-222222222222',image={id,storage_bucket:'prompt-images-private',storage_path:'11111111-1111-4111-8111-111111111111/'+id}
const original=new Blob(['ORIGINAL UNCHANGED'],{type:'image/png'})
const webp=()=>new Blob(['RIFF1234WEBPsynthetic'],{type:'image/webp'})
function fixture(){
 const objects=new Map([[image.storage_path,original]]),calls=[]
 let fail=false,lost=false,admin=true
 const codec={dimensions:async blob=>blob===original?{width:2400,height:1200}:{width:960,height:480},encode:async(blob,size)=>{calls.push({name:'encode',size});assert.equal(blob,original);return webp()}}
 const client={
  rpc:async()=>({data:admin,error:null}),
  from:()=>({select(){return this},order(){return this},range:async()=>({data:[image],error:null})}),
  storage:{from(bucket){assert.equal(bucket,image.storage_bucket);return {
   download:async path=>{calls.push({name:'download',path});return objects.has(path)?{data:objects.get(path),error:null}:{data:null,error:{statusCode:'404'}}},
   upload:async(path,blob,options)=>{calls.push({name:'upload',path,options});assert.equal(options.upsert,false);if(fail)return {error:{statusCode:'503'}};if(objects.has(path))return {error:{statusCode:'409'}};objects.set(path,blob);if(lost)throw Error('Do not expose signed URL or private paths');return {data:{path},error:null}},
   remove(){throw Error('Deletion forbidden')},
  }}},
 }
 return {objects,calls,codec,client,fail:()=>{fail=true},lost:()=>{lost=true},deny:()=>{admin=false}}
}
test('thumbnail settings cap the longest edge without cropping/upscaling and reject invalid IDs',()=>{
 for(const [w,h,expected] of [[2400,1200,{width:960,height:480}],[1200,2400,{width:480,height:960}],[1200,1200,{width:960,height:960}],[320,200,{width:320,height:200}]]){
  assert.deepEqual(model.thumbnailSize(w,h),expected)
 }
 assert.equal(model.galleryThumbnailPath(id.toUpperCase()),model.galleryThumbnailPath(id));assert.equal(model.THUMBNAIL_QUALITY,.8);assert.equal(model.galleryThumbnailPath(id),model.THUMBNAIL_PREFIX+id+'.webp');assert.throws(()=>model.galleryThumbnailPath('../foreign'));assert.throws(()=>model.thumbnailSize(0,2))
})
test('existing-image conversion creates one immutable WebP and idempotently skips it, retaining original bytes',async()=>{
 const f=fixture(),before=await original.text()
 const first=await api.ensureGalleryThumbnail(f.client,image,undefined,f.codec);assert.equal(first.status,'created')
 const second=await api.ensureGalleryThumbnail(f.client,image,undefined,f.codec);assert.equal(second.status,'skipped')
 assert.equal(f.calls.filter(c=>c.name==='upload').length,1);assert.equal(f.calls.filter(c=>c.name==='encode').length,1);assert.equal(await f.objects.get(image.storage_path).text(),before)
 assert.equal(f.calls.find(c=>c.name==='upload').options.contentType,'image/webp')
})
test('invalid existing thumbnails are retained, not overwritten; availability refusal never uploads',async()=>{
 const f=fixture();f.objects.set(model.galleryThumbnailPath(id),new Blob(['broken'],{type:'image/webp'}))
 await assert.rejects(api.ensureGalleryThumbnail(f.client,image,undefined,f.codec),/invalid/);assert.equal(f.calls.filter(c=>c.name==='upload').length,0)
 const g=fixture();g.client.storage.from=()=>({download:async path=>path===image.storage_path?{data:original,error:null}:{data:null,error:{statusCode:'403'}},upload:()=>assert.fail('Must not upload')})
 await assert.rejects(api.ensureGalleryThumbnail(g.client,image,undefined,g.codec),/availability/)
})
test('unconfirmed upload is verified on explicit rerun, while transient failures remain retryable and sanitized',async()=>{
 const f=fixture();f.lost();const first=await api.processGalleryThumbnails(f.client,undefined,f.codec)
 assert.equal(first.failed,1);assert.doesNotMatch(first.results[0].reason,/signed URL|private paths/)
 const next=await api.processGalleryThumbnails(f.client,undefined,f.codec);assert.equal(next.skipped,1);assert.equal(next.failed,0);assert.equal(next.originalBytes,original.size)
 const g=fixture();g.fail();const result=await api.processGalleryThumbnails(g.client,undefined,g.codec);assert.equal(result.failed,1);assert.equal(result.originalBytes,0);assert.equal(result.thumbnailBytes,0)
})
test('backfill verifies Admin before discovering records or accessing Storage',async()=>{
 const f=fixture();f.deny();await assert.rejects(api.processGalleryThumbnails(f.client,undefined,f.codec),/Administrator/);assert.equal(f.calls.length,0)
})
test('future upload creates thumbnails only after confirmed metadata save; thumbnail failure cannot replay a save',async()=>{
 const tags=load('../src/lib/tagSelection.ts')
 for(const failThumb of [false,true]){
  const calls=[]
  const save=load('../src/lib/saveGalleryPrompt.ts',{'./tagSelection':tags,'./galleryThumbnails':{ensureGalleryThumbnail:async(client,img,file)=>{calls.push('thumbnail');assert.equal(file,original);assert.equal(img.storage_bucket,'prompt-images-private');if(failThumb)throw Error('Thumbnail failed')}}})
  const client={storage:{from:()=>({upload:async()=>{calls.push('original');return {error:null}}})},rpc:async(name,args)=>{calls.push(name);return {data:{prompt_id:args.p_id,revision:1},error:null}}}
  const result=await save.saveGalleryPrompt(client,{form:{title:'Test',content:'Test',description:'',category_id:null,is_published:false,tag_ids:[]},existingImages:[],removedImageIds:[],newTagNames:[],pendingImages:[{file:original}]})
  assert.deepEqual(calls,['original','save_gallery_prompt','thumbnail']);assert.equal(result.warnings.length,failThumb?1:0)
 }
})
test('additive SQL binds thumbnails to parent visibility, keeps operation fences and never grants elevated roles',()=>{
 const sql=readFileSync(new URL('../supabase/migrations/20261029000000_gallery_thumbnails.sql',import.meta.url),'utf8')
 assert.match(sql,/p_path='__gallery_thumbnails_v1_960_q80\/'\|\|i.id::text\|\|'.webp'/)
 assert.match(sql,/public.is_admin\(\) or p.is_published/);assert.match(sql,/i.storage_bucket=p_bucket/);assert.match(sql,/Run as existing gallery_image_readable owner/)
 assert.match(sql,/alter policy gallery_no_legacy_storage_insert/);assert.match(sql,/alter policy gallery_simple_upload/);assert.match(sql,/storage.allow_only_operation\('object.upload'\)/)
 assert.match(sql,/security invoker set search_path=''/);assert.doesNotMatch(sql,/security definer|grant .*role|grant .*schema|alter table|update storage.buckets|delete from|drop policy/i)
 // Policy model only; not PostgreSQL execution. Reserved paths always require
 // the exact same-bucket parent even for Admin; public also requires publication.
 const allowed=(admin,published,parent,bucket,path)=>parent&&bucket==='prompt-images-private'&&path===model.galleryThumbnailPath(id)&&(admin||published)
 const writable=(admin,parent,bucket,path,operation)=>admin&&parent&&bucket===image.storage_bucket&&path===model.galleryThumbnailPath(id)&&operation==='object.upload'
 assert.ok(writable(true,true,image.storage_bucket,model.galleryThumbnailPath(id),'object.upload'))
 for(const args of [[false,true,image.storage_bucket,model.galleryThumbnailPath(id),'object.upload'],[true,false,image.storage_bucket,model.galleryThumbnailPath(id),'object.upload'],[true,true,'module-images',model.galleryThumbnailPath(id),'object.upload'],[true,true,image.storage_bucket,model.galleryThumbnailPath(id)+'/foreign','object.upload'],[true,true,image.storage_bucket,model.galleryThumbnailPath(id),'object.update']])assert.equal(writable(...args),false)
 assert.ok(allowed(false,true,true,image.storage_bucket,model.galleryThumbnailPath(id)))
 assert.equal(allowed(false,false,true,image.storage_bucket,model.galleryThumbnailPath(id)),false)
 assert.ok(allowed(true,false,true,image.storage_bucket,model.galleryThumbnailPath(id)))
 for(const admin of [false,true])for(const [parent,bucket,path]of [[false,image.storage_bucket,model.galleryThumbnailPath(id)],[true,'module-images',model.galleryThumbnailPath(id)],[true,image.storage_bucket,model.galleryThumbnailPath(id)+'/foreign']])assert.equal(allowed(admin,true,parent,bucket,path),false)
})
test('30-image inventory reports successful/skipped/failed pairs and an explicit rerun retries only failures',async()=>{
 const f=fixture(),images=Array.from({length:30},(_,n)=>({...image,id:'30000000-0000-4000-8000-'+String(n+1).padStart(12,'0'),storage_path:'original-'+n}))
 f.client.from=()=>({select(){return this},order(){return this},range:async(from,to)=>({data:images.slice(from,to+1),error:null})})
 for(let n=0;n<25;n++)f.objects.set(images[n].storage_path,original)
 for(let n=0;n<5;n++)f.objects.set(model.galleryThumbnailPath(images[n].id),webp())
 const report=await api.processGalleryThumbnails(f.client,undefined,f.codec)
 assert.deepEqual([report.total,report.created,report.skipped,report.failed],[30,20,5,5]);assert.equal(report.originalBytes,25*original.size);assert.equal(report.thumbnailBytes,25*webp().size)
 assert.deepEqual(report.results.filter(r=>r.status==='failed').map(r=>r.id),images.slice(25).map(i=>i.id))
 for(let n=25;n<30;n++)f.objects.set(images[n].storage_path,original)
 const again=await api.processGalleryThumbnails(f.client,undefined,f.codec);assert.deepEqual([again.created,again.skipped,again.failed],[5,25,0]);assert.equal(f.calls.filter(c=>c.name==='upload').length,25)
})

test('foreign buckets and missing upload acknowledgements fail without touching originals',async()=>{
 const f=fixture();await assert.rejects(api.ensureGalleryThumbnail(f.client,{...image,storage_bucket:'module-images'},undefined,f.codec),/bucket/);assert.equal(f.calls.length,0)
 const storage=f.client.storage.from;f.client.storage.from=bucket=>({...storage(bucket),upload:async()=>({data:null,error:null})})
 await assert.rejects(api.ensureGalleryThumbnail(f.client,image,undefined,f.codec),/unconfirmed/);assert.equal(await f.objects.get(image.storage_path).text(),'ORIGINAL UNCHANGED')
})
