import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require=createRequire(import.meta.url),m={exports:{}}
const code=ts.transpileModule(readFileSync(new URL('../server/gallery-image-handler.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
const model={exports:{}};new Function('module','exports',ts.transpileModule(readFileSync(new URL('../src/lib/galleryThumbnailModel.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText)(model,model.exports)
new Function('require','module','exports',code)(name=>name==='../src/lib/galleryThumbnailModel.js'?model.exports:require(name),m,m.exports)
const id='22222222-2222-4222-8222-222222222222',path='11111111-1111-4111-8111-111111111111/legacy.jpg'
function fixture({published=true,admin=true,valid=true,signError=false,thumbError=false,thumbThrow=false,url}={}){
 const calls=[],client=(base,key,options={})=>{
  const bearer=options.global?.headers.Authorization;calls.push({name:'client',bearer})
  return {auth:{getUser:async()=>({data:{user:valid?{id:'admin'}:null},error:null})},rpc:async()=>({data:admin,error:null}),
   from(){return {select(){return this},eq(column,value){assert.equal(column,'id');assert.equal(value,id);return this},maybeSingle:async()=>({data:published||bearer==='Bearer admin'?{storage_bucket:'prompt-images',storage_path:path}:null,error:null})}},
   storage:{from(bucket){return {createSignedUrl:async(key,ttl)=>{calls.push({name:'sign',bucket,key,ttl,bearer});if(key.startsWith(model.exports.THUMBNAIL_PREFIX)&&thumbThrow)throw Error('Synthetic thumbnail network failure');const failed=signError||(thumbError&&key.startsWith(model.exports.THUMBNAIL_PREFIX));return {data:failed?null:{signedUrl:url??'https://gallery-tests.invalid/storage/v1/object/sign/'+bucket+'/'+key+'?token=synthetic'},error:failed?{message:'Synthetic signing failure'}:null}}}}},
  }
 }
 return {calls,handler:m.exports.createGalleryImageHandler(()=>({url:'https://gallery-tests.invalid',key:'synthetic-anon'}),client)}
}
const request=(admin=false,bearer)=>new Request('https://app.invalid/api/'+(admin?'admin/':'')+'gallery/images/'+id+'?path=foreign&is_published=true',{headers:bearer?{Authorization:bearer}:{}})
test('public image redirects to a 60-second signature without any reader account',async()=>{
 const f=fixture(),r=await f.handler(request());assert.equal(r.status,307);assert.match(r.headers.get('location'),/\/object\/sign\//);assert.match(r.headers.get('cache-control'),/no-store/);assert.equal(f.calls.find(c=>c.name==='sign').ttl,60)
})
test('public callers cannot use admin Authorization or supplied paths/visibility to sign a private image',async()=>{
 const f=fixture({published:false}),r=await f.handler(request(false,'Bearer admin'));assert.equal(r.status,404);assert.ok(f.calls.every(c=>!c.bearer));assert.equal(f.calls.filter(c=>c.name==='sign').length,0)
})
test('authorized Admin can sign a private stored image, with bearer scoped only to Supabase calls',async()=>{
 const f=fixture({published:false}),r=await f.handler(request(true,'Bearer admin'));assert.equal(r.status,307);const call=f.calls.find(c=>c.name==='sign');assert.equal(call.key,path);assert.equal(call.bearer,'Bearer admin');assert.equal(r.headers.get('location').includes('Bearer'),false)
})
test('missing, expired and non-admin sessions cannot sign private images',async()=>{
 assert.equal((await fixture().handler(request(true))).status,401);assert.equal((await fixture({valid:false}).handler(request(true,'Bearer expired'))).status,401);assert.equal((await fixture({admin:false}).handler(request(true,'Bearer nonadmin'))).status,403)
})
test('Storage policy refusal never falls back to public URL or signing with another identity',async()=>{
 const f=fixture({signError:true}),r=await f.handler(request());assert.equal(r.status,502);assert.equal(r.headers.get('location'),null);assert.equal(f.calls.filter(c=>c.name==='client').length,1)
})
test('unexpected signing target fails closed and invalid routes/methods/config remain bounded',async()=>{
 assert.equal((await fixture({url:'https://foreign.invalid/image'}).handler(request())).status,502)
 const f=fixture();assert.equal((await f.handler(new Request('https://app.invalid/api/gallery/images/invalid'))).status,404)
 assert.equal((await f.handler(new Request('https://app.invalid/api/gallery/images/'+id,{method:'POST'}))).status,405)
 assert.equal((await m.exports.createGalleryImageHandler(()=>({}))(request())).status,503)
})

test('thumbnail variant signs only the deterministic parent-linked path; default Detail stays original',async()=>{
 const f=fixture(),r=await f.handler(new Request(request().url+'&variant=thumbnail'))
 assert.equal(r.status,307);assert.equal(f.calls.find(c=>c.name==='sign').key,model.exports.galleryThumbnailPath(id));assert.equal(f.calls.find(c=>c.name==='sign').ttl,60)
 const original=fixture();await original.handler(request());assert.equal(original.calls.find(c=>c.name==='sign').key,path)
})
test('missing, denied or interrupted thumbnail signing falls back only to the authorized original',async()=>{
 for(const options of [{thumbError:true},{thumbThrow:true}]){
  const f=fixture(options),r=await f.handler(new Request(request().url+'&variant=thumbnail'))
  assert.equal(r.status,307);assert.deepEqual(f.calls.filter(c=>c.name==='sign').map(c=>c.key),[model.exports.galleryThumbnailPath(id),path]);assert.equal(f.calls.filter(c=>c.name==='client').length,1)
 }
})
test('thumbnail query cannot bypass unpublished-image or Admin authorization; unsafe redirects fail closed',async()=>{
 const f=fixture({published:false});assert.equal((await f.handler(new Request(request().url+'&variant=thumbnail'))).status,404);assert.equal(f.calls.filter(c=>c.name==='sign').length,0)
 const admin=fixture({published:false});assert.equal((await admin.handler(new Request(request(true,'Bearer admin').url+'&variant=thumbnail',{headers:{Authorization:'Bearer admin'}}))).status,307)
 assert.equal((await fixture({url:'https://foreign.invalid/image'}).handler(new Request(request().url+'&variant=thumbnail'))).status,502)
})
