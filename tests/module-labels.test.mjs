import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import ts from 'typescript'
const require=createRequire(import.meta.url),React=require('react')
const {renderToStaticMarkup}=require('react-dom/server')
function load(path,deps={}){
 const source=ts.transpileModule(readFileSync(new URL(path,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText
 const m={exports:{}};new Function('require','module','exports',source)(name=>deps[name]??require(name),m,m.exports);return m.exports
}
const model=load('../src/lib/moduleModel.ts')
const labels=['角色','服裝','姿勢','場景','風格','構圖','光線','其他']
function renderAdmin(path,component,stateOverrides){
 let stateIndex=0
 const deps={
  react:{...React,useState:initial=>{
   const index=stateIndex++
   return [index in stateOverrides?stateOverrides[index]:typeof initial==='function'?initial():initial,()=>{}]
  }},
  'react-router-dom':{useParams:()=>({}),useSearchParams:()=>[new URLSearchParams('type=Character'),()=>{}],useLocation:()=>({}),useNavigate:()=>()=>{},Link:({to,children})=>React.createElement('a',{href:to},children)},
  '../../lib/moduleModel':model,
  '../../lib/modulesApi':{modulesApi:()=>{throw Error('Remote calls forbidden')},moduleTags:()=>{throw Error('Remote calls forbidden')}},
  '../../lib/supabase':{requireSupabase:()=>{throw Error('Remote calls forbidden')}},
  '../../lib/useDebouncedValue':{useDebouncedValue:value=>value},
  '../../lib/useModuleImageRefresh':{useModuleImageRefresh:()=>()=>{}},
  '../../components/AdminWorkspace':{AdminSections:()=>null,AdminImagePreview:()=>null},
  '../../components/SmartTagPicker':{SmartTagPicker:()=>null},
  '../../components/PromptPagination':{PromptPagination:()=>null},
  '../../components/GallerySearch':{GallerySearch:()=>null},
  '../../components/ModuleImages':{ModuleImages:()=>null},
  '../../components/SearchableFilter':{SearchableFilter:({label,options,selectedIds})=>React.createElement('select',{'aria-label':label,value:selectedIds[0]??'',onChange:()=>{}},options.map(option=>React.createElement('option',{key:option.id,value:option.id},option.name)))},
  '../../components/Status':{Loading:()=>null,ErrorMessage:()=>null},
 }
 return renderToStaticMarkup(React.createElement(load(path,deps)[component]))
}
function assertOptions(html){
 model.MODULE_TYPES.forEach((type,index)=>assert.match(html,new RegExp('<option value="'+type+'"(?: selected="")?>'+labels[index]+'</option>')))
}
test('Admin list renders Chinese type labels while keeping English filter option values and authored names',()=>{
 const rows=model.MODULE_TYPES.map((module_type,index)=>({id:String(index),name:'Character authored name '+index,module_type,is_published:true,module_images:[]}))
 const html=renderAdmin('../src/pages/admin/ModuleListPage.tsx','ModuleListPage',{0:rows,3:false})
 assertOptions(html)
 labels.forEach(label=>assert.ok(html.replace(/<[^>]*>/g,'').includes(label+' 公開')))
 assert.ok(html.includes('Character authored name 0'))
 assert.ok(html.includes('value="Character" selected=""'))
})
test('Admin editor renders Chinese type options while retaining the English saved value and user content',()=>{
 const previous=globalThis.window
 globalThis.window={history:{state:{idx:0}}}
 try{
  const html=renderAdmin('../src/pages/admin/ModuleEditorPage.tsx','ModuleEditorPage',{1:{name:'Character authored name',description:'Scene description',module_type:'Pose',content:'Style original content',is_published:false,tag_ids:[]},8:false})
  assertOptions(html)
  assert.ok(html.includes('value="Pose" selected=""'))
  for(const text of ['Character authored name','Scene description','Style original content'])assert.ok(html.includes(text))
 }finally{if(previous===undefined)delete globalThis.window;else globalThis.window=previous}
})
