// Synthetic UI fixtures only. No environment files, browser storage or remote services.
// Start: node tests/ui-final.fixtures.mjs <external-evidence-directory>
// Check: playwright-cli -s=ui-final-001 run-code --filename=<repo>/tests/ui-final.browser.js
import { createServer, transformWithEsbuild } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
const root = fileURLToPath(new URL('../', import.meta.url))
const evidence = resolve(process.argv[2])
const svg = (w, h) => 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+w+'" height="'+h+'"><rect width="100%" height="100%" fill="#b9c8bb"/><circle cx="50%" cy="25%" r="20%" fill="#f7f4ed"/><path d="M0 '+h+'L0 '+h*.6+'L'+w+' '+h*.45+'L'+w+' '+h+'Z" fill="#2f6f64"/></svg>')
const picture = (id, url) => ({id,url,thumbnail_url:url,alt_text:'合成參考圖片 '+id,storage_bucket:'module-images',storage_path:id,thumbnail_path:null})
const images = [picture('broken','/__ui-broken'),picture('good',svg(400,300))]
const prompt = {id:'fixture',title:'午後光影 · 合成圖像',description:'本機合成測試，保留自然圖片比例。',content:'  原始提示詞\n\n保留空白。  ',images:[{id:'portrait',public_url:svg(300,1200),alt_text:'合成直幅圖'},{id:'landscape',public_url:svg(900,600),alt_text:'合成橫幅圖'}],category:null,tags:[]}
const dataMock = 'export const getPrompt=async()=>('+JSON.stringify(prompt)+');export const getTaxonomy=async()=>({categories:[],tags:[]});export const getPromptsPage=async()=>({prompts:[],total:0});'
const builder = String.raw`
import {createElement,useState} from 'react';import {ModuleBuilderContext} from '../contexts/moduleBuilderContext';import {moveEntry} from '../lib/builderState';
const initial=[{id:'one',module:{id:'one',name:'午後光影',module_type:'Lighting',content:'  原文\n\n空白保留。  ',module_images:[],module_tag_links:[]}},{id:'two',module:{id:'two',name:'窗邊場景',module_type:'Scene',content:'場景原文',module_images:[],module_tag_links:[]}}];
export function ModulesArea({children}){const [entries,setEntries]=useState(initial);return createElement(ModuleBuilderContext.Provider,{value:{entries,storageError:false,toggle:id=>setEntries(v=>v.filter(e=>e.id!==id)),move:(id,d)=>setEntries(v=>moveEntry(v,id,d)),edit:(id,edited)=>setEntries(v=>v.map(e=>e.id===id?{...e,edited}:e)),reset:id=>setEntries(v=>v.map(e=>e.id===id?{...e,edited:undefined}:e)),retry:()=>{}}},children)}
`
const imageHarness = String.raw`
import React,{useEffect,useState} from '/node_modules/.vite/deps/react.js';import {createRoot} from '/node_modules/.vite/deps/react-dom_client.js';import {ModuleImages} from '/src/components/ModuleImages.tsx';import '/src/index.css';
const initial=IMAGES;
function Fixture(){const [images,setImages]=useState(initial),[mounted,setMounted]=useState(true),[thumbnail,setThumbnail]=useState(false);useEffect(()=>{window.__fixture={setImages,setMounted,setThumbnail,initial};},[]);return <main className="mx-auto max-w-xl p-4"><h1>合成圖片錯誤狀態</h1>{mounted&&<ModuleImages id="fixture" images={images} thumbnail={thumbnail} onUnavailable={()=>{window.__unavailable=(window.__unavailable||0)+1}}/>}<button className="btn-primary mt-4">主要按鈕</button><button className="btn-primary mt-4" disabled>停用按鈕</button></main>};createRoot(document.getElementById('root')).render(<Fixture/>);
`
const publicClient = String.raw`
import {mockModuleRequest} from '../mocks/modules';export const moduleMockMode=true;
export const publicModules={list:async params=>mockModuleRequest('?'+params),taxonomy:async()=>mockModuleRequest('/taxonomy'),detail:async id=>mockModuleRequest('/'+id),images:async id=>{window.__imageCalls=(window.__imageCalls||0)+1;return window.__imageResult?window.__imageResult(id):{data:{module_images:window.__fixture?.initial||[]}}}};
`
process.env.VITE_SUPABASE_URL = ''
process.env.VITE_SUPABASE_ANON_KEY = ''
const server = await createServer({root,configFile:false,envDir:false,cacheDir:resolve(evidence,'vite-cache'),server:{host:'127.0.0.1',port:5193,strictPort:true},plugins:[react(),tailwindcss(),{
  name:'ui-final-offline-fixtures',enforce:'pre',
  resolveId(id){if(id==='/__ui-images.jsx')return '\0ui-images.jsx'},
  async load(id){if(id==='\0ui-images.jsx')return transformWithEsbuild(imageHarness.replace('IMAGES',JSON.stringify(images)).replace("'/node_modules/.vite/deps/react.js'","'react'").replace("'/node_modules/.vite/deps/react-dom_client.js'","'react-dom/client'"),'ui-images.jsx',{loader:'jsx',jsx:'automatic'})},
  transform(source,id){const path=id.split('?')[0].replaceAll('\\','/');
    if(path.endsWith('/src/contexts/AuthContext.tsx'))return {code:'export function AuthProvider({children}){return children};export function useAuth(){return {isAdmin:false,loading:false,session:null,signOut:async()=>{}}}',map:null}
    if(path.endsWith('/src/lib/supabase.ts'))return {code:'export const supabase=null;export const isSupabaseConfigured=false;export function requireSupabase(){throw Error("Remote services disabled in synthetic UI tests")}',map:null}
    if(path.endsWith('/src/lib/data.ts'))return {code:dataMock,map:null}
    if(path.endsWith('/src/components/ModulesArea.tsx'))return {code:builder,map:null}
    if(path.endsWith('/src/lib/publicModules.ts'))return {code:publicClient,map:null}
  },
  configureServer(vite){vite.middlewares.use(async(req,res,next)=>{
    if(req.url==='/__ui-images'){res.setHeader('Content-Type','text/html');res.end(await vite.transformIndexHtml(req.url,'<!doctype html><html lang="zh-Hant"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/__ui-images.jsx"></script></body></html>'))}
    else if(req.url.startsWith('/__ui-broken')){res.statusCode=404;res.end()}
    else if(req.url.startsWith('/api/')){res.statusCode=403;res.end('Remote API disabled')}
    else next()
  })}
}]})
await server.listen()
console.log('Synthetic UI fixtures: http://127.0.0.1:5193; evidence: '+evidence)
