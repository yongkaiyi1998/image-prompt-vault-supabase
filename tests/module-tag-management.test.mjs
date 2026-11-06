import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
function load(path, deps = {}) {
  const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText
  const module={exports:{}};new Function('require','module','exports',code)(name=>{if(name in deps)return deps[name];throw Error('Unexpected dependency '+name)},module,module.exports);return module.exports
}
const selection=load('../src/lib/tagSelection.ts')
const api=load('../src/lib/moduleTagManagement.ts',{'./tagSelection':selection})
const tag={id:'10000000-0000-4000-8000-000000000001',name:'自然光',slug:'stable-slug',created_at:'2026-11-02',usageCount:2}
const counted=(row,count)=>({...row,module_tag_links:[{count}]})
function client(responses) {
  const calls=[]
  return {calls,from(table){assert.equal(table,'module_tags');const call={table,filters:[],action:'read'};calls.push(call);let promise;const run=()=>promise??=Promise.resolve().then(()=>{const next=responses.shift();if(next instanceof Error)throw next;if(!next)throw Error('Unexpected extra request');return next});const q={select(fields){call.fields=fields;return q},order(field){(call.order??=[]).push(field);return q},range(a,b){call.range=[a,b];return q},abortSignal(signal){call.signal=signal;return q},eq(key,value){call.filters.push([key,value]);return q},insert(value){call.action='insert';call.value=value;return q},update(value){call.action='update';call.value=value;return q},delete(){call.action='delete';return q},maybeSingle(){call.single=true;return run()},then(resolve,reject){return run().then(resolve,reject)}};return q}}
}
test('module tag listing batches 500 tags with actual relation counts, not N+1 or invented zeros',async()=>{
  const first=Array.from({length:500},(_,i)=>counted({...tag,id:String(i)},i)),second=[counted({...tag,id:'500'},7)]
  const c=client([{data:first,error:null},{data:second,error:null}]),controller=new AbortController()
  const rows=await api.readModuleTags(c,controller.signal)
  assert.equal(rows.length,501);assert.equal(rows[499].usageCount,499);assert.equal(rows[500].usageCount,7);assert.equal(c.calls.length,2)
  assert.deepEqual(c.calls.map(c=>c.range),[[0,499],[500,999]]);assert(c.calls.every(c=>c.fields.endsWith('module_tag_links(count)')&&c.signal===controller.signal))
})
test('missing, invalid or denied association counts fail closed instead of displaying zero',async()=>{
  for(const row of [{...tag},{...tag,module_tag_links:[{count:null}]},counted(tag,-1)])await assert.rejects(api.readModuleTags(client([{data:[row],error:null}])),/無法確認/)
  await assert.rejects(api.readModuleTags(client([{data:null,error:{code:'42501'}}])),/載入失敗/)
})
test('names reuse existing normalization, reject duplicates and limits without writing',async()=>{
  assert.equal(api.moduleTagName('  自然   光 ',[]),'自然 光')
  assert.throws(()=>api.moduleTagName('ＣＯＬＯＲ',[{id:'x',name:'color'}]),/相同名稱/)
  for(const value of ['', ' '.repeat(5),'字'.repeat(41)])assert.throws(()=>api.moduleTagName(value,[]),/1–40/)
  const c=client([]);await assert.rejects(api.createModuleTag(c,' 自然光 ',[tag]),/相同名稱/);assert.equal(c.calls.length,0)
})
test('create explicitly persists once through module_tags and handles concurrent duplicate rejection',async()=>{
  const c=client([{data:[tag],error:null}]);const saved=await api.createModuleTag(c,' 自然光 ',[])
  assert.equal(saved.id,tag.id);assert.equal(c.calls.length,1);assert.equal(c.calls[0].action,'insert');assert.equal(c.calls[0].value.name,'自然光');assert.match(c.calls[0].value.slug,/^[0-9a-f-]{36}$/);assert(!('id' in c.calls[0].value))
  await assert.rejects(api.createModuleTag(client([{data:null,error:{code:'23505'}}]),'自然光',[]),error=>/相同名稱/.test(error.message)&&!error.needsReview)
})
test('rename preserves stable ID, slug and references with a conditional original-name guard',async()=>{
  const renamed={...tag,name:'午後光影'},c=client([{data:[renamed],error:null}]);assert.deepEqual(await api.renameModuleTag(c,tag,' 午後光影 ',[tag]),renamed)
  assert.deepEqual(c.calls[0].value,{name:'午後光影'});assert.deepEqual(c.calls[0].filters,[['id',tag.id],['name',tag.name]])
  const unchanged=client([]);assert.equal((await api.renameModuleTag(unchanged,tag,tag.name,[tag])).id,tag.id);assert.equal(unchanged.calls.length,0)
  await assert.rejects(api.renameModuleTag(client([{data:[],error:null}]),tag,'變更',[tag]),error=>error.needsReview)
})
test('delete rechecks exact current name/count and refuses stale counts, renames and missing tags',async()=>{
  for(const row of [counted(tag,3),counted({...tag,name:'已改名'},2),null]){const c=client([{data:row,error:null}]);await assert.rejects(api.deleteModuleTag(c,tag),error=>error.needsReview);assert.equal(c.calls.length,1);assert.equal(c.calls[0].action,'read')}
  const c=client([{data:counted(tag,2),error:null},{data:[{id:tag.id}],error:null}]);await api.deleteModuleTag(c,tag);assert.equal(c.calls.length,2);assert.deepEqual(c.calls[1].filters,[['id',tag.id],['name',tag.name]]);assert.equal(c.calls[1].action,'delete')
})
test('uncertain acknowledgements never retry and require manual review; permission denial remains bounded',async()=>{
  for(const response of [new Error('connection lost'),{data:null,error:null},{data:null,error:{code:''}}]){const c=client([response]);await assert.rejects(api.createModuleTag(c,'新標籤',[]),error=>error.needsReview&&/未自動重試/.test(error.message));assert.equal(c.calls.length,1)}
  await assert.rejects(api.createModuleTag(client([{data:null,error:{code:'42501'}}]),'新標籤',[]),error=>/權限/.test(error.message)&&!error.needsReview)
})
test('existing schema supports distinct association counts, stable-ID rename, Admin-only writes and link-only cascade',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/20261022000000_module_library.sql',import.meta.url),'utf8')
  assert.match(sql,/tag_id uuid references public\.module_tags on delete cascade/);assert.match(sql,/primary key\(module_id, tag_id\)/);assert.match(sql,/module_tags_manage[\s\S]*?using\(public\.is_admin\(\)\) with check\(public\.is_admin\(\)\)/)
  assert.match(sql,/module_tags_name_unique[\s\S]*?lower\(btrim\(name\)\)/)
})
