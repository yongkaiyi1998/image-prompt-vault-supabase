// Offline Gallery regression checks: node tests/gallery.browser.mjs [screenshot-directory]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const profile = await mkdtemp(join(tmpdir(), 'gallery-browser-'))
const screenshots = process.argv[2] || profile
await mkdir(screenshots, { recursive: true })
const category = { id: '10000000-0000-4000-8000-000000000001', name: '日常光影', slug: 'editorial' }
const tags = [
  { id: '20000000-0000-4000-8000-000000000001', name: '溫暖色調', slug: 'warm' },
  { id: '20000000-0000-4000-8000-000000000002', name: '安靜片刻', slug: 'quiet' },
  { id: '20000000-0000-4000-8000-000000000003', name: 'AnUnbrokenTagNameThatMustWrapInsideTheCard', slug: 'long' },
]
const rows = Array.from({ length: 30 }, (_, index) => {
  const [width, height] = [[600, 900], [900, 600], [700, 700], [1200, 500]][index % 4]
  const colors = ['#cfb28d', '#668078', '#b99f91', '#c9b96f']
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '" viewBox="0 0 ' + width + ' ' + height + '"><rect width="100%" height="100%" fill="' + colors[index % 4] + '"/><circle cx="' + width * .65 + '" cy="' + height * .3 + '" r="' + width * .19 + '" fill="#f4e7d9" opacity=".8"/><path d="M0 ' + height + 'L0 ' + height * .65 + 'Q' + width * .4 + ' ' + height * .25 + ' ' + width + ' ' + height * .8 + 'L' + width + ' ' + height + 'Z" fill="#2f6f64" opacity=".65"/></svg>'
  const id = '30000000-0000-4000-8000-' + String(index + 1).padStart(12, '0')
  return {
    id, title: index === 2 ? 'LongUnbrokenTitle'.repeat(7) : ['午後的窗邊', '山間的一封信', '緩慢生活的提案', '光落下的地方'][index % 4] + ' · ' + (index + 1),
    content: 'Synthetic fixture only.', description: index === 5 ? null : '保留自然的比例，讓光影與細節自在呼吸。' + '很長的描述也應保持整齊、緊湊與易讀。'.repeat(4),
    category_id: category.id, category, tags: index === 5 ? [] : tags,
    is_published: true, created_at: '2026-01-01', updated_at: '2026-01-01',
    images: index === 5 ? [] : [{
      id, alt_text: '合成測試圖 ' + width + '×' + height,
      public_url: '/api/gallery/images/' + id,
    }],
    fixtureSvg: svg,
  }
})
rows[2].content=('【合成提示詞】\n保留原文、空白與換行。這是供版面驗證的長內容。\n\n').repeat(30)
rows[0].images.push({...rows[0].images[0],id:'40000000-0000-4000-8000-000000000001',public_url:'/api/gallery/images/40000000-0000-4000-8000-000000000001'})
const dataMock = 'const rows='+JSON.stringify(rows)+';const taxonomy='+JSON.stringify({categories:[category],tags})+';'+String.raw`
const g=window.__gallery={calls:[],pending:{},active:0,maxActive:0,failAppend:false,overlap:false,holdPage:0,holdSearch:null,initialFailed:false,taxonomyCalls:0,failTaxonomy:location.search.includes('taxonomy=error')};
export async function getTaxonomy(){g.taxonomyCalls++;if(g.failTaxonomy)throw Error('Synthetic taxonomy failure');return taxonomy}
export async function getPromptsPage({search='',categoryId='',tagIds=[],page=1,pageSize=12}={}){
 const call={search,categoryId,tagIds,page,pageSize};g.calls.push(call);g.active++;g.maxActive=Math.max(g.active,g.maxActive);
 try{
  if((location.search.includes('initial=held')&&g.calls.length===1)||g.holdPage===page||g.holdSearch===search)await new Promise(resolve=>{g.pending[search+':'+page]=resolve});
  if(search==='fixture-error'&&!g.initialFailed){g.initialFailed=true;throw Error('Synthetic gallery failure')}
  if(page===2&&g.failAppend)throw Error('Synthetic append failure');
  const matches=rows.filter(p=>(search==='fixture-error'||p.title.includes(search))&&(!categoryId||p.category_id===categoryId)&&tagIds.every(id=>p.tags.some(t=>t.id===id)));
  let prompts=matches.slice((page-1)*pageSize,page*pageSize);
  if(g.overlap&&page===2)prompts=[matches[11],...prompts.slice(0,11)];
  return {prompts,total:matches.length};
 }finally{g.active--}
}
export const getPrompt=async id=>{if(g.denyDetail)throw Error('Synthetic record unavailable');const row=id==='private-fixture'?{...rows[0],images:[{...rows[0].images[0],public_url:'/api/admin/gallery/images/'+rows[0].id}]}:rows.find(p=>p.id===id);if(!row)throw Error('Synthetic missing prompt');return g.forceOriginal?{...row,images:row.images.map(i=>({...i,public_url:i.public_url+'?originalFailureFixture=1'}))}:row};
`;
process.env.VITE_SUPABASE_URL = ''
process.env.VITE_SUPABASE_ANON_KEY = ''
const lateResponses = []
const thumbnailProof = new Map()
let publicImageRequests = 0
let holdOriginal = false, failOriginal = false
const originalResponses = []
let failImage = true
let lateReleased = false, brokenRequests = 0, moduleFailed = true, moduleReleased = false
const brokenImageRequests = []
const moduleResponses = []
const server = await createServer({
  root, envDir: false, cacheDir: join(screenshots, 'vite-cache'), server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'offline-gallery-fixtures', enforce: 'pre',
    transform(source, id) {
      const path = id.split('?')[0].replaceAll('\\', '/')
      if (path.endsWith('/src/lib/data.ts')) return { code: dataMock, map: null }
      if (path.endsWith('/src/lib/publicModules.ts')) return {code:`
        let signature=0;
        const record=(n)=>({id:'50000000-0000-4000-8000-'+String(n).padStart(12,'0'),name:'合成模組 '+n,description:'僅供圖片狀態測試',module_type:'Character',content:'Synthetic only',module_tag_links:[],module_images:n===3?[]:[{id:'image-'+n,url:'/__module-image/'+(n===1?'slow':'broken')+'?signature='+signature,alt_text:'合成模組圖'}]});
        export const moduleMockMode=true;
        export const publicModules={list:async()=>{signature++;return {data:[1,2,3].map(record),pagination:{total:3}}},taxonomy:async()=>({data:{tags:[],types:[]}}),detail:async()=>({data:record(1)}),images:async()=>({data:{module_images:record(1).module_images}})};
      `,map:null}
      if (path.endsWith('/src/lib/supabase.ts')) return {
        code: "export const supabase=null;export const isSupabaseConfigured=true;export function requireSupabase(){throw Error('No live Supabase in Gallery browser tests')}",
        map: null,
      }
    },
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        const path = request.url.split('?')[0]
        if (thumbnailProof.has(path)) { const item=thumbnailProof.get(path);response.setHeader('Content-Type',item.type);response.setHeader('Cache-Control','no-store');response.end(item.bytes);return }
        if (path.startsWith('/__module-image/')) {
          response.setHeader('Content-Type','image/svg+xml')
          if (path.endsWith('broken') && moduleFailed) {response.statusCode=404;response.end();return}
          if (path.endsWith('slow') && !moduleReleased) moduleResponses.push(response)
          else response.end(rows[1].fixtureSvg)
          return
        }
        if (path.startsWith('/api/gallery/images/')) {
          publicImageRequests++
          const row = path.endsWith('40000000-0000-4000-8000-000000000001') ? rows[1] : rows.find(row => path === '/api/gallery/images/' + row.id)
          response.setHeader('Cache-Control', 'no-store')
          if (!row) { response.statusCode=404; response.end(); return }
          response.setHeader('Content-Type', 'image/svg+xml')
          if (failOriginal && !request.url.includes('variant=thumbnail')) { response.statusCode=502;response.end();return }
          if (holdOriginal && !request.url.includes('variant=thumbnail')) { originalResponses.push({ response, svg: row.fixtureSvg, id: path.split('/').at(-1) }); return }
          if (row === rows[8]) {
            brokenRequests++
            const query = new URL(request.url, 'http://fixture.invalid').searchParams
            brokenImageRequests.push({ variant: query.get('variant'), retry: query.get('retry') })
            if (failImage && !request.url.includes('retry=')) { response.statusCode=404; response.end(); return }
            if (request.url.includes('retry=')) failImage=false
          }
          if (row === rows[9] && request.url.includes('variant=thumbnail')) { response.statusCode=404;response.end();return }
          response.setHeader('Content-Type', 'image/svg+xml')
          if (row === rows[0] && !lateReleased) lateResponses.push(response)
          else response.end(row.fixtureSvg)
        } else next()
      })
    },
  }],
})
await server.listen()
const base = server.resolvedUrls.local[0].replace(/\/$/, '')
let browser, socket, nextId = 0, count = 0
const pending = new Map(), errors = []
// The complete viewport/gesture/encoder suite needs more than two minutes on slower hosts.
// Individual condition waits remain bounded independently.
const timeout = setTimeout(() => { browser?.kill(); throw Error('Gallery browser checks timed out') }, 300000)
try {
  browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
    '--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run',
    '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  const endpoint = await new Promise((resolve, reject) => {
    let output = ''
    browser.stderr.on('data', data => { output += data; const match = output.match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]) })
    browser.on('error', reject)
    browser.on('exit', code => reject(Error('Browser exited: ' + code)))
  })
  socket = new WebSocket(endpoint)
  await once(socket, 'open')
  function send(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++nextId
      pending.set(id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }))
    })
  }
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) {
      const waiter = pending.get(message.id); pending.delete(message.id)
      if (message.error) waiter.reject(Error(message.error.message)); else waiter.resolve(message.result)
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    if (message.method === 'Fetch.requestPaused') {
      const local = message.params.request.url.startsWith(base + '/')
      void send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', {
        requestId: message.params.requestId, ...(local ? {} : { errorReason: 'BlockedByClient' }),
      }, message.sessionId)
    }
  })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const command = (method, params = {}) => send(method, params, sessionId)
  await command('Runtime.enable'); await command('Page.enable')
  await command('Fetch.enable', { patterns: [{ urlPattern: 'http*', requestStage: 'Request' }] })
  async function evaluate(expression) {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails) throw Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  async function wait(expression) {
    for (let i = 0; i < 200; i++) {
      if (await evaluate('Boolean(' + expression + ')')) return
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    await screenshot('failure')
    throw Error('Wait failed: ' + expression)
  }
  const gallery = 'ul[aria-label="提示詞圖庫"]'
  const selector = JSON.stringify(gallery)
  async function screenshot(name) {
    await new Promise(resolve=>setTimeout(resolve,240))
    const image = await command('Page.captureScreenshot', { format: 'png' })
    await writeFile(join(screenshots, name + '.png'), Buffer.from(image.data, 'base64'))
  }
  const results = []
  const check = async (name, task) => {
    try { await task(); count++; results.push(name); console.log('PASS ' + name) }
    catch (error) {
      await screenshot('failure').catch(() => {})
      await writeFile(join(screenshots, 'browser-results.json'), JSON.stringify({ pass: count, fail: 1, results, failedTest: name, error: String(error.stack ?? error), actual: error.actual, expected: error.expected, errors }, null, 2))
      throw error
    }
  }
  await command('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.__observers=[];
    const mode=new URLSearchParams(location.search).get('observer');
    if(mode==='native'){
      const Native=IntersectionObserver;
      window.IntersectionObserver=class extends Native{constructor(cb,options){super(cb,options);window.__rootMargin=options.rootMargin}};
    }else if(mode==='missing'){window.IntersectionObserver=undefined}
    else window.IntersectionObserver=class{
      constructor(cb,options){this.cb=cb;this.options=options;this.active=true;window.__observers.push(this)}
      observe(target){if(mode==='throw')throw Error('Synthetic observer unavailable');this.target=target}
      disconnect(){this.active=false}
      fire(){this.cb([{isIntersecting:true,target:this.target}])}
    };
  ` })
  const length = 'document.querySelector(' + selector + ')?.children.length'
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const click = text => evaluate(`(()=>{const button=[...document.querySelectorAll('button,a')].find(b=>b.textContent.trim()===${JSON.stringify(text)}||((${JSON.stringify(text)})==='返回靈感庫'&&['關閉提示詞詳情','關閉詳情'].includes(b.getAttribute('aria-label'))));if(!button)throw Error('Missing control: '+${JSON.stringify(text)});button.click()})()`)
  const navigate = async (path = '/') => { await command('Page.navigate', {url:base+path}); await wait('!!window.__gallery') }
  async function search(value) {
    await evaluate('(()=>{const input=document.querySelector("input[aria-label=搜尋提示詞]");Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(input,' + JSON.stringify(value) + ');input.dispatchEvent(new Event("input",{bubbles:true}))})()')
  }
  const ids = () => evaluate('[...document.querySelector(' + selector + ').querySelectorAll("a")].map(a=>a.pathname)')
  const showCards = async count => { await wait(length+'==='+count); await pause(30) }
  await command('Emulation.setDeviceMetricsOverride', { width:1280,height:1100,deviceScaleFactor:1,mobile:false })
  await navigate('/?initial=held')
  await check('initial skeleton retains responsive columns and only one bounded batch is requested', async () => {
    await wait('!!window.__gallery.pending[":1"]')
    await screenshot('gallery-loading')
    const result=await evaluate('(()=>{const s=document.querySelector("[aria-label=正在載入靈感]");return {display:getComputedStyle(s).display,columns:getComputedStyle(s).gridTemplateColumns.split(" ").length,cards:s.children.length,calls:window.__gallery.calls}})()')
    assert.equal(result.display,'grid');assert.equal(result.columns,3);assert.equal(result.cards,12)
    assert.equal(result.calls.length,1);assert.equal(result.calls[0].page,1);assert.equal(result.calls[0].pageSize,12)
    await evaluate('window.__gallery.pending[":1"]()');await showCards(12)
  })
  await check('leading image is eager, remaining images lazy, and delayed media resolves to its natural ratio', async () => {
    const result=await evaluate('(()=>{const g=document.querySelector('+selector+');const i=g.querySelector("img"),r=i.parentElement.getBoundingClientRect();window.__lateFrame={height:r.height,width:r.width};return {height:r.height,width:r.width,leading:i.loading,others:[...g.querySelectorAll("img")].slice(1).map(i=>i.loading),status:i.parentElement.textContent}})()')
    assert.equal(result.leading,'eager');assert.ok(result.others.every(v=>v==='lazy'))
    assert.equal(await evaluate('!!document.querySelector('+selector+').querySelector(".gallery-card-metadata")'),false)
    assert.equal(await evaluate('document.querySelector('+selector+').querySelector("a").getAttribute("aria-label")'),rows[0].title)
    assert.ok(Math.abs(result.height/result.width-.75)<.01);assert.match(result.status,/圖片載入中/)
    await evaluate('const anchor=document.querySelector('+selector+').children[4];anchor.scrollIntoView({block:"center"});anchor.querySelector("a").focus({preventScroll:true});window.__anchorTop=anchor.getBoundingClientRect().top')
    lateReleased=true;for(const response of lateResponses)response.end(rows[0].fixtureSvg)
    await wait('document.querySelector('+selector+').querySelector("img").naturalWidth>0')
    await wait('Math.abs(document.querySelector('+selector+').querySelector("img").parentElement.getBoundingClientRect().height / document.querySelector('+selector+').querySelector("img").parentElement.getBoundingClientRect().width - 1.5)<.01')
    await wait('Math.abs(document.querySelector('+selector+').children[4].getBoundingClientRect().top-window.__anchorTop)<2')
  })
  await check('missing and failed images stay usable; manual image retry uses the public route without navigation', async () => {
    await evaluate('document.querySelector('+selector+').children[8].scrollIntoView({block:"center"})')
    await wait('!!document.querySelector("button[aria-label^=重試圖片]")')
    assert.equal(await evaluate('document.querySelectorAll("[aria-label=尚無參考圖片]").length'),1)
    assert.equal(await evaluate('document.querySelectorAll("a button,button a").length'),0)
    assert.equal(brokenRequests,2);await pause(120);assert.equal(brokenRequests,2)
    const before=await evaluate('document.querySelector("button[aria-label^=重試圖片]").closest("article").querySelector("a > div").getBoundingClientRect().height')
    await evaluate('document.querySelector("button[aria-label^=重試圖片]").focus()')
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'),'2px')
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'})
    await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await wait('document.querySelector('+selector+').children[8].querySelector("img")?.naturalWidth>0')
    assert.equal(await evaluate('location.pathname'),'/');assert.equal(brokenRequests,3)
    assert.equal(await evaluate('document.activeElement.pathname'),'/prompts/'+rows[8].id)
    assert.equal(await evaluate('new URL(document.querySelector('+selector+').children[8].querySelector("img").src).pathname'),'/api/gallery/images/'+rows[8].id)
    assert.equal(await evaluate('new URL(document.querySelector('+selector+').children[8].querySelector("img").src).searchParams.get("retry")'),'1')
    assert.equal(await evaluate('new URL(document.querySelector('+selector+').children[8].querySelector("img").src).searchParams.get("variant")'),'thumbnail')
    await evaluate('document.querySelector('+selector+').children[9].scrollIntoView({block:"center"})')
    await wait('document.querySelector('+selector+').children[9].querySelector("img")?.naturalWidth>0')
    assert.equal(await evaluate('new URL(document.querySelector('+selector+').children[9].querySelector("img").src).searchParams.has("variant")'),false)
    const after=await evaluate('document.querySelector('+selector+').children[8].querySelector("a > div").getBoundingClientRect().height')
    assert.ok(before>0&&after>0)
    assert.ok(Math.abs(after/before-2)<.02) // previously unknown portrait replaces the 4:3 estimate
    await evaluate('document.querySelector('+selector+').querySelectorAll("img").forEach(i=>i.loading="eager")')
    await wait('[...document.querySelector('+selector+').querySelectorAll("img")].every(i=>i.complete&&i.naturalWidth>0)')
  })
  for(const [width,columns] of [[1728,4],[1280,3],[820,2],[390,2],[320,2]]){
    await command('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<640})
    await evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))')
    await evaluate('scrollTo(0,0);document.activeElement?.blur()');await pause(60);await screenshot('gallery-top-'+width)
    await evaluate('document.querySelector('+selector+').scrollIntoView({block:"start"});scrollBy(0,-100)')
    await check(width+'px Masonry: deterministic packing, natural image ratios, card text and no overflow',async()=>{
      const result=await evaluate('(()=>{const g=document.querySelector('+selector+');return {display:getComputedStyle(g).display,columns:getComputedStyle(g).gridTemplateColumns.split(" ").length,gap:parseFloat(getComputedStyle(g).columnGap),overflow:document.documentElement.scrollWidth>innerWidth,cards:[...g.children].map(li=>{const a=li.querySelector("article"),r=a.getBoundingClientRect();return {x:r.x,y:r.y,height:r.height,box:li.getBoundingClientRect().height,width:r.width}}),images:[...g.querySelectorAll("img")].map(i=>({ratio:i.getBoundingClientRect().width/i.getBoundingClientRect().height,frame:i.parentElement.getBoundingClientRect().width/i.parentElement.getBoundingClientRect().height,fit:getComputedStyle(i).objectFit,natural:i.naturalWidth/i.naturalHeight}))}})()')
      assert.equal(result.display,'grid');assert.equal(result.columns,columns);assert.equal(result.overflow,false)
      assert.ok(result.cards.every(c=>c.box>=c.height-1&&c.box-c.height<4.1))
      assert.ok(result.images.every(i=>Math.abs(i.ratio-i.natural)<.01&&Math.abs(i.frame-i.natural)<.01&&i.fit==='contain'))
      assert.ok(result.images.some(i=>i.natural<1)&&result.images.some(i=>i.natural>1)&&result.images.some(i=>i.natural===1))
      const lanes=Array(columns).fill(result.cards[0].y)
      const xs=[...new Set(result.cards.map(c=>Math.round(c.x)))].sort((a,b)=>a-b)
      for(const card of result.cards){
        const lane=lanes.indexOf(Math.min(...lanes))
        assert.ok(Math.abs(card.x-xs[lane])<1,JSON.stringify({card,lane,lanes,xs}))
        assert.ok(Math.abs(card.y-lanes[lane])<1)
        lanes[lane]+=Math.ceil(card.height/4)*4+Math.ceil(result.gap/4)*4
      }
      assert.ok(result.cards.every(c=>Math.abs(c.width-result.cards[0].width)<1))
      await screenshot('gallery-'+width)
    })
  }
  await check('long titles/tags remain contained and keyboard navigation follows source order through Masonry',async()=>{
    assert.equal(await evaluate('getComputedStyle(document.querySelector('+selector+').children[2].querySelector("h2")).webkitLineClamp'),'2')
    assert.equal(await evaluate('[...document.querySelector('+selector+').querySelectorAll("span")].every(s=>s.scrollWidth<=s.clientWidth+1)'),true)
    await evaluate('document.querySelector('+selector+').querySelector("a").focus()')
    for(let i=0;i<12;i++){
      assert.equal(await evaluate('document.activeElement.pathname'),'/prompts/'+rows[i].id)
      if(i<11){await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})}
    }
    assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'),'2px')
  })
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1100,deviceScaleFactor:1,mobile:false})
  await navigate();await showCards(12)
  await check('observer/manual races request each page only once and preserve mounted cards while appending',async()=>{
    // Test append stability after image geometry settles, separately from lazy-load/ratio tests.
    await evaluate('document.querySelector('+selector+').querySelectorAll("img").forEach(i=>i.loading="eager")')
    await wait('!document.querySelector('+selector+').querySelector("[role=status]")')
    await evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))')
    await evaluate('window.__gallery.holdPage=2;window.__firstCard=document.querySelector('+selector+').firstElementChild;window.__prefix=[...document.querySelector('+selector+').children].map(li=>({row:li.style.gridRow,column:li.style.gridColumn}));const o=window.__observers.at(-1);for(let n=0;n<8;n++)o.fire();[...document.querySelectorAll("button")].find(b=>b.textContent==="載入更多").click()')
    await wait('!!window.__gallery.pending[":2"]')
    assert.equal(await evaluate(length),12)
    assert.equal(await evaluate('window.__gallery.calls.filter(c=>c.page===2).length'),1)
    assert.equal(await evaluate('window.__gallery.maxActive'),1)
    assert.equal(await evaluate('document.querySelectorAll("[aria-label=正在載入靈感]").length'),0)
    await evaluate('window.__gallery.holdPage=0;window.__gallery.pending[":2"]()');await showCards(24)
    assert.equal(await evaluate('window.__firstCard===document.querySelector('+selector+').firstElementChild'),true)
    assert.deepEqual(await evaluate('[...document.querySelector('+selector+').children].slice(0,12).map(li=>({row:li.style.gridRow,column:li.style.gridColumn}))'),await evaluate('window.__prefix'))
    const loaded=await ids();assert.equal(new Set(loaded).size,24)
    await click('載入更多');await showCards(30)
    await wait('document.body.textContent.includes("已顯示全部靈感")')
    await evaluate('window.__observers.at(-1).fire()');await pause(100)
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,3])
    assert.equal(await evaluate('[...document.querySelectorAll("button")].some(b=>b.textContent==="載入更多")'),false)
  })
  await navigate();await showCards(12)
  await check('append failure preserves prior cards, stops auto retries and retries the same bounded page',async()=>{
    await evaluate('window.__gallery.failAppend=true;window.__firstCard=document.querySelector('+selector+').firstElementChild;void 0')
    await click('載入更多');await wait('document.querySelector("[role=alert]")?.textContent.includes("Synthetic append failure")')
    assert.equal(await evaluate(length),12)
    await pause(120);assert.equal(await evaluate('window.__gallery.calls.filter(c=>c.page===2).length'),1)
    await evaluate('window.__gallery.failAppend=false');await click('重新載入');await showCards(24)
    assert.equal(await evaluate('window.__firstCard===document.querySelector('+selector+').firstElementChild'),true)
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,2])
  })
  await navigate();await showCards(12)
  await check('overlapping response IDs are deduplicated and loading ends despite overlap',async()=>{
    await evaluate('window.__gallery.overlap=true');await click('載入更多');await showCards(23)
    await click('載入更多');await showCards(29)
    const loaded=await ids();assert.equal(new Set(loaded).size,29)
    assert.equal(await evaluate('window.__gallery.calls.some(c=>c.page>3)'),false)
    assert.equal(await evaluate('document.body.textContent.includes("已顯示全部靈感")'),true)
  })
  await navigate();await showCards(12)
  await check('rapid debounced search ignores superseded initial results and never mixes queries',async()=>{
    await evaluate('window.__gallery.holdSearch="stale-search"')
    await search('stale-search');await wait('!!window.__gallery.pending["stale-search:1"]')
    await search('午後');await wait(length+'===8')
    await evaluate('window.__gallery.pending["stale-search:1"]()');await pause(100)
    assert.equal(await evaluate(length),8)
    assert.equal(await evaluate('[...document.querySelector('+selector+').querySelectorAll("h2")].every(h=>h.textContent.includes("午後"))'),true)
    assert.equal(await evaluate('!!document.querySelector("[aria-label=正在載入靈感]")'),false)
  })
  await navigate();await showCards(12)
  await check('a superseded append cannot add stale cards or clear the new query loading state',async()=>{
    await evaluate('window.__gallery.holdPage=2');await click('載入更多');await wait('!!window.__gallery.pending[":2"]')
    await evaluate('window.__gallery.holdSearch="山間"')
    await search('山間');await wait('!!window.__gallery.pending["山間:1"]')
    await evaluate('window.__gallery.pending[":2"]()');await pause(100)
    assert.equal(await evaluate('!!document.querySelector("[aria-label=正在載入靈感]")'),true)
    await evaluate('window.__gallery.pending["山間:1"]()');await showCards(8)
    assert.equal(await evaluate(length),8)
    assert.equal(await evaluate('[...document.querySelector('+selector+').querySelectorAll("h2")].every(h=>h.textContent.includes("山間"))'),true)
    assert.equal(await evaluate('document.querySelectorAll("[role=alert]").length'),0)
  })
  await navigate();await showCards(12)
  await check('category and repeated tags retain AND semantics, append context and clear filters',async()=>{
    await click('全部分類');await click('日常光影');await showCards(12)
    await click('全部標籤');await click('溫暖色調');await click('安靜片刻');await click('完成');await showCards(12)
    await click('載入更多');await showCards(24)
    assert.equal(await evaluate('new URLSearchParams(location.search).get("category")'),'editorial')
    assert.deepEqual(await evaluate('new URLSearchParams(location.search).getAll("tag")'),['warm','quiet'])
    assert.equal(await evaluate('window.__gallery.calls.at(-1).tagIds.length'),2)
    assert.ok(!(await ids()).includes('/prompts/'+rows[5].id))
    await click('清除篩選');await showCards(12)
    assert.equal(await evaluate('location.search'),'')
  })
  await navigate('/?q=午後&category=editorial&tag=warm&tag=quiet');await showCards(8)
  await check('empty results, initial failure/retry, invalid filters and legacy page normalization remain usable',async()=>{
    await search('nothing-matches');await wait('document.body.textContent.includes("暫時沒有匹配的靈感")')
    await click('清除所有篩選');await showCards(12)
    await search('fixture-error');await wait('document.querySelector("[role=alert]")?.textContent.includes("Synthetic gallery failure")')
    await click('重新載入');await showCards(12)
    await navigate('/?category=missing');await wait('document.body.textContent.includes("暫時沒有匹配的靈感")')
    assert.equal(await evaluate('window.__gallery.calls.length'),0)
    await navigate('/?category=editorial&page=2');await showCards(12)
    assert.equal(await evaluate('new URLSearchParams(location.search).has("page")'),false)
    assert.equal(await evaluate('new URLSearchParams(location.search).get("category")'),'editorial')
  })
  await navigate('/?taxonomy=error')
  await check('taxonomy failures retry without an endless loading state',async()=>{
    await wait('document.querySelector("[role=alert]")?.textContent.includes("Synthetic taxonomy failure")')
    const before=await evaluate('window.__gallery.taxonomyCalls')
    await evaluate('window.__gallery.failTaxonomy=false');await click('重新載入');await showCards(12)
    assert.equal(await evaluate('window.__gallery.taxonomyCalls'),before+1)
  })
  for(const mode of ['missing','throw']){
    await navigate('/?observer='+mode);await showCards(12)
    await check('manual Load More remains usable when IntersectionObserver is '+mode,async()=>{
      await click('載入更多');await showCards(24)
      assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2])
    })
  }
  const context='/?category=editorial&tag=warm&tag=quiet'
  await navigate(context);await showCards(12);await click('載入更多');await showCards(24)
  await check('Detail return and browser Back revalidate loaded batches and restore filters and scroll',async()=>{
    for(const back of [false,true]){
      await evaluate('document.querySelector('+selector+').children[18].scrollIntoView({block:"center"})')
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
      await evaluate('window.__returnTop=document.querySelector('+selector+').children[18].getBoundingClientRect().top')
      await evaluate('document.querySelector('+selector+').children[18].querySelector("a").click()')
      await wait('location.pathname.startsWith("/prompts/")&&!!document.querySelector("h1")')
      assert.equal(await evaluate('Object.keys(history.state.usr.galleryReturn).sort().join(",")'),'anchorId,anchorOffset,pages,scrollY,search')
      if(back)await evaluate('history.back()');else await click('返回靈感庫')
      await wait('!document.querySelector(".gallery-detail-dialog")')
      await wait('document.activeElement.closest("li")?.dataset.promptId===document.querySelector('+selector+').children[18].dataset.promptId')
      await showCards(24)
      await wait('Math.abs(document.querySelector('+selector+').children[18].getBoundingClientRect().top-window.__returnTop)<5')
      assert.equal(await evaluate('document.activeElement.closest("li")?.dataset.promptId'),await evaluate('document.querySelector('+selector+').children[18].dataset.promptId'))
      assert.equal(await evaluate('new URLSearchParams(location.search).get("category")'),'editorial')
      assert.deepEqual(await evaluate('new URLSearchParams(location.search).getAll("tag")'),['warm','quiet'])
      assert.equal(new Set(await ids()).size,24)
    }
    const previousDocument=await evaluate('performance.timeOrigin')
    await command('Page.reload');await wait('performance.timeOrigin!=='+previousDocument+'&&!!window.__gallery');await showCards(24)
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2])
    await navigate('/prompts/'+rows[0].id);await wait('!!document.querySelector("h1")')
    await click('返回靈感庫');await showCards(12)
    assert.equal(await evaluate('location.search'),'')
  })
  brokenRequests=0;brokenImageRequests.length=0;failImage=true
  await navigate('/prompts/'+rows[8].id)
  await check('Gallery Detail exposes image failure and retries the same authorized route',async()=>{
    await wait('document.body.textContent.includes("圖片載入失敗")')
    assert.equal(await evaluate('document.querySelectorAll("button button,a button").length'),0)
    await click('重試圖片')
    await wait('document.querySelector("button[aria-label=點擊放大查看圖片] img")?.naturalWidth>0')
    // Direct Detail requests its preview as well as the original. Only the original is retried.
    assert.deepEqual(brokenImageRequests.filter(r=>r.variant!=='thumbnail').map(r=>r.retry),[null,'1'])
    assert.equal(brokenImageRequests.filter(r=>r.variant==='thumbnail').length,1)
    assert.equal(brokenRequests,3);await pause(120);assert.equal(brokenRequests,3)
    console.log('DETAIL RETRY REQUESTS '+JSON.stringify(brokenImageRequests))
    assert.equal(await evaluate('document.querySelector("button[aria-label=點擊放大查看圖片] img").classList.contains("object-contain")'),true)
    await evaluate('document.querySelector("button[aria-label=點擊放大查看圖片]").click()')
    await wait('document.querySelector("dialog img")?.naturalWidth>0')
    assert.equal(await evaluate('document.querySelector("dialog").matches(":modal")'),true)
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    for(const width of [320,390,820,1280,1728]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<640})
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
    }
  })
  await navigate('/prompts/private-fixture')
  await check('private Detail failures and retries stay closed without a public image fallback',async()=>{
    await wait('document.body.textContent.includes("圖片載入失敗")')
    const before=publicImageRequests
    await click('重試圖片')
    await wait('document.body.textContent.includes("圖片載入失敗")')
    assert.equal(publicImageRequests,before)
    assert.equal(await evaluate('document.querySelectorAll("img[src^=\\\"/api/gallery/images/\\\"]").length'),0)
  })
  await navigate('/modules')
  await check('Module thumbnails reserve space, expose pending/failure/retry independently and recover',async()=>{
    await wait('document.querySelectorAll("article").length===3')
    await wait('!!document.querySelector("article button[aria-label=重試圖片]")')
    const before=await evaluate('(()=>{const img=document.querySelector("article img");img.scrollIntoView({block:"center"});return img.parentElement.getBoundingClientRect().height})()')
    assert.equal(await evaluate('document.querySelector("article").textContent.includes("圖片載入中")'),true)
    assert.equal(await evaluate('document.querySelectorAll("button button").length'),0)
    moduleReleased=true;for(const response of moduleResponses)response.end(rows[1].fixtureSvg)
    await wait('document.querySelector("article .module-visual-image").dataset.ready==="true"')
    const after=await evaluate('document.querySelector("article img").parentElement.getBoundingClientRect().height')
    assert.ok(before>0 && after>0)
    // Accepted Library cards have square stages; contain preserves the painted image ratio.
    assert.ok(Math.abs(before-after)<1)
    assert.equal(await evaluate('(()=>{const img=document.querySelector("article img"),frame=img.parentElement.getBoundingClientRect(),box=img.getBoundingClientRect();return img.naturalWidth>0&&img.naturalHeight>0&&Math.abs(frame.width-box.width)<1&&Math.abs(frame.height-box.height)<1&&getComputedStyle(img).objectFit==="contain"})()'),true)
    const retry=await evaluate('(()=>{const b=document.querySelector("article button[aria-label=重試圖片]");b.scrollIntoView({block:"center"});const r=b.getBoundingClientRect();return {width:r.width,height:r.height,reachable:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest("button")===b}})()')
    assert.ok(retry.width>=44&&retry.height>=44&&retry.reachable)
    assert.equal(await evaluate('document.querySelectorAll("article [aria-label=無參考圖片]").length'),0)
    assert.equal(await evaluate('document.body.textContent.includes("無參考圖片")'),true)
    moduleFailed=false
    await pause(5100) // preserve the existing five-second refresh cooldown
    await evaluate('document.querySelector("article button[aria-label=重試圖片]").click()')
    await wait('!document.querySelector("article button[aria-label=重試圖片]")')
    assert.equal(await evaluate('document.querySelectorAll("article img").length'),2)
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),'預覽 合成模組 2')
    for(const width of [320,390,820,1280,1728]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1100,deviceScaleFactor:1,mobile:width<640})
      await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
      assert.equal(await evaluate('getComputedStyle(document.querySelector("article").parentElement).display'),'grid')
      await evaluate('document.querySelector("article").scrollIntoView({block:"center"})')
      await screenshot('modules-'+width)
    }
  })
  await command('Emulation.setDeviceMetricsOverride',{width:390,height:700,deviceScaleFactor:1,mobile:true})
  await navigate('/?observer=native');await wait(length+'>=12')
  await check('native IntersectionObserver automatically prefetches near the bottom and stops at the final batch',async()=>{
    assert.equal(await evaluate('window.__rootMargin'),'600px')
    assert.equal(await evaluate('window.__gallery.calls[0].page'),1)
    while(await evaluate(length)<30){
      const before=await evaluate(length)
      await evaluate('document.querySelector('+selector+').nextElementSibling.scrollIntoView({block:"center"})')
      await wait(length+'>'+before)
    }
    await pause(100)
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,3])
    assert.equal(await evaluate('window.__gallery.maxActive'),1)
  })
  await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
  await navigate();await showCards(12)
  async function setTheme(value) {
    if(await evaluate('!!document.querySelector("select[aria-label=網站配色]")')) {
      await evaluate('(()=>{const s=document.querySelector("select[aria-label=網站配色]");s.value='+JSON.stringify(value)+';s.dispatchEvent(new Event("change",{bubbles:true}))})()')
    } else {
      await evaluate('document.querySelector("button[aria-label=網站配色]").click()')
      await wait('document.querySelector(".archive-theme-dialog")?.matches(":modal")')
      await evaluate('document.querySelector(".archive-theme-option[data-palette='+value+']").click()')
      await wait('!document.querySelector(".archive-theme-dialog")')
    }
    await wait('document.documentElement.dataset.theme==='+JSON.stringify(value))
    await wait('!document.documentElement.classList.contains("theme-transitioning")')
  }
  await check('all four themes preserve mounted Gallery and persist through reload',async()=>{
    await evaluate('window.__themeCard=document.querySelector('+selector+').firstElementChild;void 0')
    for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){
      await setTheme(theme)
      assert.equal(await evaluate('window.__themeCard===document.querySelector('+selector+').firstElementChild'),true)
      await evaluate('scrollTo(0,0);document.activeElement?.blur()');await pause(60);await screenshot('theme-'+theme+'-gallery')
      await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await evaluate('scrollTo(0,0)');await pause(50);await screenshot('theme-'+theme+'-mobile')
      await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
    }
    const previous=await evaluate('performance.timeOrigin');await command('Page.reload');await wait('performance.timeOrigin!=='+previous+'&&!!window.__gallery');await showCards(12)
    assert.equal(await evaluate('document.documentElement.dataset.theme'),'pastel-mint')
  })
  await command('DOM.enable');await command('CSS.enable')
  const fontDocument=await command('DOM.getDocument')
  const fontEvidence=[]
  for(const selector of ['.site-brand span','#gallery-title','.gallery-card h2']){
    const {nodeId}=await command('DOM.querySelector',{nodeId:fontDocument.root.nodeId,selector})
    const {fonts}=await command('CSS.getPlatformFontsForNode',{nodeId})
    fontEvidence.push({selector,fonts:fonts.map(({familyName,isCustomFont})=>({familyName,isCustomFont}))})
  }
  assert.ok(fontEvidence.every(row=>row.fonts.length>0),JSON.stringify(fontEvidence))
  await writeFile(join(screenshots,'typography.json'),JSON.stringify(fontEvidence,null,2))
  await check('routed Detail retains decoded thumbnail while the authorized original is delayed',async()=>{
    await setTheme('editorial');await evaluate('window.__retainedCard=document.querySelector('+selector+').firstElementChild;window.__retainedCard.scrollIntoView({block:"center"})')
    await wait('document.querySelector('+selector+').querySelector("img").complete&&document.querySelector('+selector+').querySelector("img").naturalWidth>0')
    holdOriginal=true
    await evaluate('window.__retainedCard.querySelector("a").click()')
    await wait('document.querySelector(".gallery-detail-dialog")?.matches(":modal")&&!!document.querySelector(".gallery-transition-image canvas")')
    await wait('!!document.querySelector(".detail-image-open img")')
    assert.ok([240,320].includes(await evaluate('document.querySelector(".gallery-transition-image").getAnimations()[0]?.effect.getTiming().duration')))
    await pause(80);await screenshot('detail-opening-frame')
    assert.equal(await evaluate('window.__retainedCard===document.querySelector('+selector+').firstElementChild'),true)
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".gallery-transition-image")).opacity'),'1')
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".detail-main-image")).opacity'),'0')
    assert.equal(await evaluate('document.querySelectorAll(".gallery-detail-dialog button button,.gallery-detail-dialog a button").length'),0)
    await pause(360)
    assert.equal(await evaluate('(()=>{const s=document.querySelector(".detail-image-well").getBoundingClientRect(),c=document.querySelector(".gallery-transition-image").getBoundingClientRect(),i=window.__retainedCard.querySelector("img"),ratio=i.naturalWidth/i.naturalHeight,w=Math.min(s.width,s.height*ratio),h=w/ratio;return Math.abs(c.width-w)<1&&Math.abs(c.height-h)<1&&Math.abs(c.left-(s.left+(s.width-w)/2))<1&&Math.abs(c.top-(s.top+(s.height-h)/2))<1})()'),true)
    await screenshot('detail-loading-1280')
    holdOriginal=false;for(const item of originalResponses.splice(0))item.response.end(item.svg)
    await wait('document.querySelector(".detail-main-image")?.classList.contains("is-loaded")')
    await wait('getComputedStyle(document.querySelector(".gallery-transition-image")).opacity==="0"')
    await evaluate('document.querySelector(".detail-image-open").click()')
    await wait('document.querySelector(".gallery-lightbox")?.matches(":modal")')
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await wait('!document.querySelector(".gallery-lightbox").matches(":modal")')
    assert.equal(await evaluate('document.querySelector(".gallery-detail-dialog").matches(":modal")'),true)
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(12)
  })
  await check('failed original retains the decoded preview and explicit retry recovers',async()=>{
    await pause(80)
    failOriginal=true
    await evaluate('window.__gallery.forceOriginal=true')
    await evaluate('document.querySelector('+selector+').firstElementChild.scrollIntoView({block:"center"})')
    await wait('document.querySelector('+selector+').querySelector("img").complete&&document.querySelector('+selector+').querySelector("img").naturalWidth>0')
    await evaluate('document.querySelector('+selector+').querySelector("a").click()')
    await wait('document.querySelector(".gallery-detail-dialog")?.textContent.includes("目前顯示預覽圖")')
    assert.equal(await evaluate('!!document.querySelector(".gallery-transition-image canvas")'),true)
    await pause(350);await screenshot('detail-original-error-1280')
    failOriginal=false;await evaluate('window.__gallery.forceOriginal=false');await click('重試圖片');await wait('document.querySelector(".detail-main-image")?.classList.contains("is-loaded")')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(12)
  })
  await check('metadata refusal discards the preview; explicit authorized retry reveals the original',async()=>{
    await evaluate('window.__gallery.denyDetail=true;document.querySelector('+selector+').querySelector("a").click()')
    await wait('document.querySelector(".gallery-detail-dialog")?.textContent.includes("Synthetic record unavailable")')
    assert.equal(await evaluate('!!document.querySelector(".gallery-transition-image canvas")'),false)
    await evaluate('window.__gallery.denyDetail=false');await click('重新載入')
    await wait('document.querySelector(".detail-main-image")?.classList.contains("is-loaded")&&getComputedStyle(document.querySelector(".detail-main-image")).opacity==="1"')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(12)
  })
  await check('return revalidation failure preserves mounted cards and retries the same loaded batches',async()=>{
    await navigate();await showCards(12);await click('載入更多');await showCards(24)
    await evaluate('window.__beforeReturn=document.querySelector('+selector+').firstElementChild;window.__gallery.failAppend=true;window.__beforeReturn.querySelector("a").click();void 0')
    await wait('!!document.querySelector(".gallery-detail-dialog")');await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    await wait('document.body.textContent.includes("Synthetic append failure")')
    assert.equal(await evaluate('window.__beforeReturn===document.querySelector('+selector+').firstElementChild'),true)
    await showCards(24)
    await evaluate('window.__gallery.failAppend=false');await click('重新載入');await wait('!document.body.textContent.includes("Synthetic append failure")')
    await wait('window.__gallery.calls.length===6');assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,1,2,1,2])
    await navigate('/?qa=after-return');await showCards(12)
  })
  for(const [width,theme,index] of [[320,'editorial',0],[390,'pastel-lavender',1],[820,'pastel-blush',2],[1280,'pastel-mint',1],[1728,'editorial',0]]){
    await check('editorial Detail at '+width+'px in '+theme+' preserves image geometry and long content',async()=>{
      await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<640});await setTheme(theme)
      await evaluate('document.querySelector('+selector+').children['+index+'].scrollIntoView({block:"center"})')
      await wait('document.querySelector('+selector+').children['+index+'].querySelector("img")?.naturalWidth>0')
      await evaluate('document.querySelector('+selector+').children['+index+'].querySelector("a").click()')
      await wait('document.querySelector(".gallery-detail-dialog .detail-main-image")?.classList.contains("is-loaded")');await pause(380)
      const result=await evaluate('(()=>{const d=document.querySelector(".gallery-detail-dialog"),i=d.querySelector(".detail-main-image"),panel=d.querySelector(".detail-information");return {dialogWidth:d.clientWidth,viewport:innerWidth,clientWidth:document.documentElement.clientWidth,overflow:d.scrollWidth>d.clientWidth,fit:getComputedStyle(i).objectFit,panelWidth:panel.getBoundingClientRect().width,imageWidth:i.getBoundingClientRect().width,imageHeight:i.getBoundingClientRect().height,stageWidth:d.querySelector(".detail-image-well").getBoundingClientRect().width,stageHeight:d.querySelector(".detail-image-well").getBoundingClientRect().height,ratio:i.naturalWidth/i.naturalHeight,dialog:d.matches(":modal"),focus:d.contains(document.activeElement)}})()')
      assert.equal(result.overflow,false);assert.equal(result.fit,'contain');assert.equal(result.dialog,true);assert.equal(result.focus,true)
      assert.ok(result.stageWidth<=width&&result.dialogWidth<=width&&result.viewport<=width+1,JSON.stringify(result))
      assert.ok(result.imageWidth<=result.stageWidth+1&&result.imageHeight<=result.stageHeight+1,JSON.stringify(result))
      await writeFile(join(screenshots,'detail-'+width+'-metrics.json'),JSON.stringify(result,null,2))
      if(width>=1024)assert.ok(result.panelWidth>=280&&result.panelWidth<=410)
      else assert.ok(result.stageHeight<=Math.min(result.stageWidth/result.ratio,650)+1,JSON.stringify(result))
      await screenshot('detail-'+width+'-'+theme)
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(12)
      await wait('document.activeElement.closest("li")?.dataset.promptId===document.querySelector('+selector+').children['+index+'].dataset.promptId')
    })
  }
  await check('Back/Forward interrupts motion safely; refreshed Detail is standalone',async()=>{
    await evaluate('document.querySelector('+selector+').querySelector("a").click()');await wait('!!document.querySelector(".gallery-detail-dialog")')
    await evaluate('history.back()');await pause(30);await evaluate('history.forward()');await wait('location.pathname.startsWith("/prompts/")&&document.querySelector(".gallery-detail-dialog")?.matches(":modal")')
    const previous=await evaluate('performance.timeOrigin');await command('Page.reload');await wait('performance.timeOrigin!=='+previous+'&&!!document.querySelector("#detail-title")')
    assert.equal(await evaluate('!!document.querySelector(".gallery-detail-dialog")'),false)
    assert.equal(await evaluate('!!document.querySelector('+selector+')'),false)
    await click('返回靈感庫');await showCards(12)
  })
  await check('reduced motion skips image expansion and theme changes retain temporary Builder edits',async()=>{
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await evaluate('document.querySelector('+selector+').querySelector("a").click()');await wait('!!document.querySelector(".gallery-detail-dialog")')
    assert.equal(await evaluate('document.querySelector(".gallery-transition-image")?.getAnimations().length??0'),0)
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    await command('Emulation.setEmulatedMedia',{features:[]})
    await evaluate('[...document.querySelectorAll("nav a")].find(a=>a.textContent==="模組庫").click()');await wait('document.querySelectorAll("article").length===3')
    await evaluate('document.querySelector("article button[aria-pressed]").click()');await click('開啟 Builder')
    await wait('!!document.querySelector("textarea")')
    await evaluate('(()=>{const t=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(t,"保留暫時編輯\\n\\nexact content");t.dispatchEvent(new Event("input",{bubbles:true}));window.__editor=t})()')
    await setTheme('pastel-blush')
    assert.equal(await evaluate('document.querySelector("textarea")===window.__editor'),true)
    assert.equal(await evaluate('document.querySelector("textarea").value'),'保留暫時編輯\n\nexact content')
    await click('還原原文');await pause(40)
    await navigate();await showCards(12)
  })

  const press = async label => {
    const lastPath=await evaluate('location.pathname')
    const current = rows.find(row=>'/prompts/'+row.id===lastPath)
    if(current)await wait('document.querySelector("#detail-title")?.textContent==='+JSON.stringify(current.title))
    await evaluate('document.querySelector(".gallery-detail-dialog button[aria-label='+label+']").click()')
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
  }
  const pointer = async (x,y) => {
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:'left',clickCount:1})
    await command('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:'left',clickCount:1})
  }
  await check('Prompt neighbours follow the filtered feed and automatically load one bounded next batch',async()=>{
    await navigate('/?category=editorial&tag=warm&tag=quiet');await showCards(12)
    const expected=rows.filter(r=>r.tags.length)
    const historyBefore=await evaluate('history.length')
    await evaluate('window.__gallery.holdPage=2;window.__navigationCard=document.querySelector('+selector+').firstElementChild;document.querySelector('+selector+').children[11].querySelector("a").click();void 0')
    await wait('location.pathname==="/prompts/'+expected[11].id+'"&&!!document.querySelector(".detail-browse")')
    await press('下一則提示詞');await wait('!!window.__gallery.pending[":2"]')
    assert.equal(await evaluate('location.pathname'),'/prompts/'+expected[11].id)
    assert.equal(await evaluate('document.querySelector("button[aria-label=下一則提示詞]").disabled'),true)
    assert.match(await evaluate('document.querySelector(".detail-browse-status").textContent'),/正在載入下一則/)
    await evaluate('window.__gallery.holdPage=0;window.__gallery.pending[":2"]()')
    await wait('location.pathname==="/prompts/'+expected[12].id+'"')
    assert.equal(await evaluate('history.length'),historyBefore+1)
    assert.equal(await evaluate('window.__navigationCard===document.querySelector('+selector+').firstElementChild'),true)
    assert.equal(await evaluate('window.__gallery.calls.at(-1).categoryId'),category.id)
    assert.deepEqual(await evaluate('window.__gallery.calls.at(-1).tagIds'),tags.slice(0,2).map(t=>t.id))
    await evaluate('document.querySelector("button[aria-label=上一則提示詞]").focus()')
    await press('上一則提示詞');await wait('location.pathname==="/prompts/'+expected[11].id+'"')
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),'上一則提示詞')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(24)
    await wait('document.activeElement.closest("li")?.dataset.promptId==="'+expected[11].id+'"')
    assert.equal(await evaluate('location.search'),'?category=editorial&tag=warm&tag=quiet')
  })
  await check('Prompt next-batch failures stop and explicit Retry resumes without losing the current Prompt',async()=>{
    await navigate('/?qa=prompt-retry');await showCards(12)
    await evaluate('window.__gallery.failAppend=true;document.querySelector('+selector+').children[11].querySelector("a").click()')
    await wait('location.pathname==="/prompts/'+rows[11].id+'"');await press('下一則提示詞')
    await wait('document.querySelector(".detail-browse-status[role=alert]")')
    assert.equal(await evaluate('location.pathname'),'/prompts/'+rows[11].id)
    const calls=await evaluate('window.__gallery.calls.length');await pause(120)
    assert.equal(await evaluate('window.__gallery.calls.length'),calls)
    await evaluate('window.__gallery.failAppend=false');await click('重試下一則')
    await wait('location.pathname==="/prompts/'+rows[12].id+'"')
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,2])
    for(let index=13;index<30;index++){
      await press('下一則提示詞');await wait('location.pathname==="/prompts/'+rows[index].id+'"')
    }
    assert.equal(await evaluate('document.querySelector("button[aria-label=下一則提示詞]").disabled'),true)
    assert.deepEqual(await evaluate('window.__gallery.calls.map(c=>c.page)'),[1,2,2,3])
    await press('下一則提示詞');assert.equal(await evaluate('location.pathname'),'/prompts/'+rows[29].id)
    await press('上一則提示詞');await wait('location.pathname==="/prompts/'+rows[28].id+'"')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await showCards(30)
    await wait('document.activeElement.closest("li")?.dataset.promptId==="'+rows[28].id+'"')
    const offset=await evaluate('document.activeElement.closest("li").getBoundingClientRect().top')
    // The final card may be limited by the document's maximum scroll position.
    assert.ok(offset>70&&offset<1000,'Restored card must remain visible: '+offset)
  })
  await check('Previous cancels pending Next navigation while the same bounded request finishes',async()=>{
    await navigate('/?qa=cancel-next');await showCards(12)
    await evaluate('window.__gallery.holdPage=2;document.querySelector('+selector+').children[11].querySelector("a").click()')
    await wait('location.pathname==="/prompts/'+rows[11].id+'"');await press('下一則提示詞');await wait('!!window.__gallery.pending[":2"]')
    await press('上一則提示詞');await wait('location.pathname==="/prompts/'+rows[10].id+'"')
    await evaluate('window.__gallery.holdPage=0;window.__gallery.pending[":2"]()');await showCards(24);await pause(80)
    assert.equal(await evaluate('location.pathname'),'/prompts/'+rows[10].id)
    await evaluate('history.back()');await wait('!document.querySelector(".gallery-detail-dialog")')
    assert.equal(await evaluate('location.pathname'),'/')
  })
  await check('distinct image switching clears stale preview immediately and ignores delayed earlier originals',async()=>{
    await navigate('/?qa=image-identity');await showCards(12)
    await wait('document.querySelector('+selector+').querySelector("img").naturalWidth>0')
    holdOriginal=true
    await evaluate('window.__gallery.forceOriginal=true;document.querySelector('+selector+').querySelector("a").click()')
    await wait('document.querySelector(".gallery-transition-image canvas")');await pause(380)
    const promptPath=await evaluate('location.pathname')
    await press('下一張圖片')
    await wait('document.querySelector(".detail-main-image")?.getAttribute("src").includes("40000000")')
    assert.equal(await evaluate('!!document.querySelector(".gallery-transition-image")'),false)
    assert.equal(await evaluate('document.querySelector(".detail-image-controls span").textContent'),'2 / 2')
    assert.equal(await evaluate('location.pathname'),promptPath)
    for(const item of originalResponses.filter(item=>item.id===rows[0].id))item.response.end(item.svg)
    await pause(60)
    assert.equal(await evaluate('document.querySelector(".detail-main-image").classList.contains("is-loaded")'),false)
    holdOriginal=false;for(const item of originalResponses.splice(0))if(!item.response.writableEnded)item.response.end(item.svg)
    await wait('document.querySelector(".detail-main-image.is-loaded")')
    assert.equal(await evaluate('document.querySelector(".detail-main-image").naturalWidth/document.querySelector(".detail-main-image").naturalHeight'),1.5)
    await press('上一張圖片');await press('下一張圖片');await press('上一張圖片')
    await wait('document.querySelector(".detail-main-image.is-loaded")')
    assert.equal(await evaluate('document.querySelector(".detail-image-controls span").textContent'),'1 / 2')
    assert.match(await evaluate('document.querySelector(".detail-main-image").getAttribute("src")'),new RegExp(rows[0].id))
    await evaluate('window.__gallery.forceOriginal=false');await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
  })
  await check('mobile Detail DOM and Tab order follow title, images, metadata and Copy',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:320,height:1000,deviceScaleFactor:1,mobile:true})
    await navigate('/?qa=focus-order');await showCards(12)
    await evaluate('document.querySelector('+selector+').querySelector("a").click()')
    await wait('document.querySelector(".detail-main-image.is-loaded")');await pause(380)
    // The accepted floating Close is out of document flow but remains in native Tab order.
    const result=await evaluate('(()=>{const d=document.querySelector(".gallery-detail-dialog"),nodes=[...d.querySelectorAll("a,button")].filter(e=>!e.disabled&&e.getClientRects().length),close=d.querySelector(".detail-mobile-close");window.__focusNodes=nodes;return {positions:nodes.filter(e=>e!==close).map(e=>e.getBoundingClientRect().top),labels:nodes.map(e=>e.getAttribute("aria-label")||e.textContent.trim()),closeCount:d.querySelectorAll(".detail-mobile-close").length,fixedClose:getComputedStyle(close).position,overflow:d.scrollWidth>d.clientWidth}})()')
    assert.equal(result.overflow,false)
    assert.equal(result.closeCount,1);assert.equal(result.fixedClose,'fixed')
    assert.ok(result.positions.every((top,index)=>index===0||top>=result.positions[index-1]-1),JSON.stringify(result))
    assert.ok(result.labels.indexOf('下一張圖片')<result.labels.indexOf('複製完整提示詞'))
    await evaluate('window.__focusNodes[0].focus()')
    for(let index=0;index<result.labels.length;index++){
      assert.equal(await evaluate('document.activeElement===window.__focusNodes['+index+']'),true)
      if(index<result.labels.length-1){await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})}
    }
    const visibleFocus=await evaluate('(()=>{const t=document.querySelector(".detail-toolbar").getBoundingClientRect(),f=document.activeElement.getBoundingClientRect();return{toolbar:t.top,bottom:t.bottom,focus:f.top,end:f.bottom}})()');assert.ok(visibleFocus.toolbar>=-1&&visibleFocus.toolbar<=12,JSON.stringify(visibleFocus));assert.ok(visibleFocus.focus>=visibleFocus.bottom&&visibleFocus.end<=1001,JSON.stringify(visibleFocus))
    await screenshot('detail-mobile-keyboard-320');await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
  })
  await check('contextual desktop panel exposes working backdrop, preserves inside clicks and reflows at 200% zoom equivalent',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
    await navigate('/?qa=backdrop');await showCards(12)
    await evaluate('document.querySelector('+selector+').querySelector("a").click()');await wait('document.querySelector(".detail-main-image.is-loaded")');await pause(380)
    const rect=await evaluate('(()=>{const r=document.querySelector(".detail-shell-modal").getBoundingClientRect();return{x:r.x,y:r.y,width:r.width}})()')
    assert.ok(rect.width/1280>=.83&&rect.width/1280<=.91,JSON.stringify(rect));assert.ok(rect.x>=48)
    await pointer(rect.x+20,rect.y+75);assert.equal(await evaluate('document.querySelector(".gallery-detail-dialog").matches(":modal")'),true)
    await pointer(rect.x/2,200);await wait('!document.querySelector(".gallery-detail-dialog")')
    await command('Emulation.setDeviceMetricsOverride',{width:640,height:500,deviceScaleFactor:2,mobile:false})
    await evaluate('document.querySelector('+selector+').querySelector("a").click()');await wait('document.querySelector(".detail-main-image.is-loaded")');await pause(380)
    assert.equal(await evaluate('document.querySelector(".gallery-detail-dialog").scrollWidth<=640'),true)
    assert.equal(await evaluate('[...document.querySelector(".detail-toolbar").querySelectorAll("button")].every(b=>b.getBoundingClientRect().height>=44)'),true)
    await screenshot('detail-200-percent-reflow');await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
  })

  await check('native Chromium IME commits Chinese and Japanese without duplicating pre-edit text or querying intermediate composition',async()=>{
    await navigate('/?qa=ime');await showCards(12)
    await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").focus()')
    const before=await evaluate('window.__gallery.calls.length')
    await command('Input.imeSetComposition',{text:'a',selectionStart:1,selectionEnd:1})
    assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").value'),'a')
    await pause(360)
    assert.equal(await evaluate('new URLSearchParams(location.search).get("q")'),null)
    assert.equal(await evaluate('window.__gallery.calls.length'),before)
    await command('Input.insertText',{text:'啊'})
    await wait('new URLSearchParams(location.search).get("q")==="啊"')
    assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").value'),'啊')
    await wait('window.__gallery.calls.at(-1).search==="啊"')
    await evaluate('document.querySelector("button[aria-label=清除搜尋]").click()')
    await wait('!new URLSearchParams(location.search).get("q")')
    await command('Input.imeSetComposition',{text:'nihon',selectionStart:5,selectionEnd:5})
    await pause(340)
    assert.equal(await evaluate('new URLSearchParams(location.search).get("q")'),null)
    await command('Input.insertText',{text:'日本'})
    await wait('new URLSearchParams(location.search).get("q")==="日本"')
    assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").value'),'日本')
    await click('清除篩選');await wait('document.querySelector("input[aria-label=搜尋提示詞]").value===""')
    await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").focus()')
    await command('Input.insertText',{text:'hello'})
    await command('Input.imeSetComposition',{text:'a',selectionStart:1,selectionEnd:1})
    await command('Input.insertText',{text:'啊'})
    await wait('new URLSearchParams(location.search).get("q")==="hello啊"')
    assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").value'),'hello啊')
    await screenshot('gallery-ime-committed')
    await click('清除篩選');await wait('document.querySelector("input[aria-label=搜尋提示詞]").value===""')
    await search('光落');await wait('window.__gallery.calls.at(-1).search==="光落"')
    assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋提示詞]").value'),'光落')
  })
  await check('Gallery theme chooser exposes selected state, Escape restores focus and filter panels stay contained',async()=>{
    for(const width of [320,390,820,1280,1728]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<640})
      await navigate('/?qa=chooser');await showCards(12)
      await evaluate('document.querySelector("button[aria-label=網站配色]").click()')
      await wait('document.querySelector(".archive-theme-dialog")?.matches(":modal")')
      const themeResult=await evaluate('(()=>{const d=document.querySelector(".archive-theme-dialog"),r=d.getBoundingClientRect();return{left:r.left,right:r.right,overflow:d.scrollWidth>d.clientWidth,selected:d.querySelectorAll("[aria-pressed=true]").length,focus:d.contains(document.activeElement),targets:[...d.querySelectorAll("button")].every(b=>b.getBoundingClientRect().height>=44)}})()')
      assert.ok(themeResult.left>=0&&themeResult.right<=width);assert.equal(themeResult.overflow,false);assert.equal(themeResult.selected,1);assert.equal(themeResult.focus,true);assert.equal(themeResult.targets,true)
      if(width===390||width===1280)await screenshot('theme-chooser-'+width)
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await wait('!document.querySelector(".archive-theme-dialog")')
      assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")'),'網站配色')
      await evaluate('document.querySelector("button[aria-controls]").click()')
      await wait('document.querySelector("dialog[aria-label=選擇分類]")?.matches(":modal")')
      const filter=await evaluate('(()=>{const d=document.querySelector("dialog[aria-label=選擇分類]"),r=d.getBoundingClientRect();return {left:r.left,right:r.right,overflow:d.scrollWidth>d.clientWidth}})()')
      assert.ok(filter.left>=0&&filter.right<=width);assert.equal(filter.overflow,false)
      if(width===390||width===1280)await screenshot('gallery-filters-'+width)
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await wait('!document.querySelector("dialog[aria-label=選擇分類]")')
    }
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
    await navigate('/modules');await click('圖庫');await showCards(12)
    await evaluate('document.querySelector("button[aria-label=網站配色]").click()');await wait('document.querySelector(".archive-theme-dialog")?.matches(":modal")')
    await evaluate('history.back()');await wait('location.pathname==="/modules"&&!document.querySelector(".archive-theme-dialog")')
    await click('圖庫');await showCards(12)
    assert.equal(await evaluate('!!document.querySelector(".archive-theme-dialog")'),false)
  })
  await check('image-only Gallery reveals a gradient title on hover and keyboard focus without resizing; mobile remains image-only',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
    await command('Emulation.setEmulatedMedia',{features:[{name:'hover',value:'hover'},{name:'pointer',value:'fine'}]})
    await navigate('/?qa=image-only');await showCards(12);await wait('document.querySelector(".gallery-card-media").naturalWidth>0');await pause(50)
    const state=()=>evaluate('(()=>{const a=document.querySelector(".gallery-card-link"),r=a.getBoundingClientRect(),c=a.querySelector(".gallery-card-caption");return{height:r.height,width:r.width,opacity:getComputedStyle(c).opacity,background:getComputedStyle(c).backgroundImage,name:a.getAttribute("aria-label"),captionHeight:c.getBoundingClientRect().height,metadata:!!a.querySelector(".gallery-card-metadata"),fit:getComputedStyle(a.querySelector("img")).objectFit}})()')
    const initial=await state();assert.equal(initial.opacity,'0');assert.equal(initial.metadata,false);assert.equal(initial.name,rows[0].title);assert.equal(initial.fit,'contain');assert.match(initial.background,/linear-gradient/)
    const rect=await evaluate('(()=>{const r=document.querySelector(".gallery-card-link").getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+30}})()')
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',...rect});await pause(240)
    const hovered=await state();assert.equal(hovered.opacity,'1');assert.equal(hovered.height,initial.height);await screenshot('gallery-hover-1280')
    await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});await evaluate('document.querySelector(".gallery-card-link").focus()');await pause(240)
    assert.equal((await state()).opacity,'1');assert.equal(await evaluate('getComputedStyle(document.activeElement).outlineWidth'),'2px');await screenshot('gallery-focus-1280')
    await evaluate('document.activeElement.blur()')
    for(const width of [320,390]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:true})
      await command('Emulation.setTouchEmulationEnabled',{enabled:true})
      await command('Emulation.setEmulatedMedia',{features:[{name:'hover',value:'none'},{name:'pointer',value:'coarse'}]})
      await wait('getComputedStyle(document.querySelector(".gallery-card-caption")).opacity==="0"');assert.equal((await state()).opacity,'0')
      const result=await evaluate('(()=>{const g=document.querySelector("ul[aria-label=提示詞圖庫]");return{columns:getComputedStyle(g).gridTemplateColumns.split(" ").length,overflow:document.documentElement.scrollWidth>innerWidth,sidebar:getComputedStyle(document.querySelector(".archive-sidebar")).position,images:[...g.querySelectorAll(".gallery-card-caption")].every(c=>getComputedStyle(c).opacity==="0")}})()')
      assert.equal(result.columns,2);assert.equal(result.overflow,false);assert.equal(result.sidebar,'static');assert.equal(result.images,true)
      await screenshot('gallery-image-only-'+width)
    }
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});await command('Emulation.setEmulatedMedia',{features:[]})
  })
  await check('Category and Tag capsules share one wrapping row, use distinct theme colors, and Detail filters preserve search and AND tags',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true})
    await navigate('/?category=editorial&tag=warm');await showCards(12)
    for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){
      await setTheme(theme)
      const result=await evaluate('(()=>{const row=document.querySelector(".archive-selected-chips"),chips=[...row.children],c=chips.map(n=>{const s=getComputedStyle(n),r=n.getBoundingClientRect();return {color:s.color,bg:s.backgroundColor,border:s.borderRadius,height:r.height,overflow:n.scrollWidth>n.clientWidth+1,name:n.textContent}});return{wrap:getComputedStyle(row).flexWrap,chips:c,overflow:document.documentElement.scrollWidth>innerWidth}})()')
      assert.equal(result.wrap,'wrap');assert.notEqual(result.chips[0].color,result.chips[1].color);assert.ok(result.chips.every(c=>c.height>=44&&!c.overflow&&c.border==='999px'&&!c.name.startsWith('#')));assert.equal(result.overflow,false)
      await evaluate('scrollTo(0,0);document.activeElement?.blur()');await screenshot('chips-'+theme+'-390')
    }
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector(".detail-tags a")')
    const links=await evaluate('[...document.querySelectorAll(".detail-tags a")].map(a=>({href:a.getAttribute("href"),label:a.getAttribute("aria-label")}))')
    assert.ok(links.every(l=>new URL(l.href,base).searchParams.get('category')==='editorial'&&new URL(l.href,base).searchParams.getAll('tag').includes('warm')))
    assert.ok(links.filter(l=>l.label.startsWith('篩選標籤')).some(l=>new URL(l.href,base).searchParams.getAll('tag').length===2))
    await screenshot('detail-chips-390')
    await evaluate('document.querySelector(".detail-tags a[aria-label=篩選標籤：安靜片刻]").click()')
    await wait('location.pathname==="/"&&new URLSearchParams(location.search).getAll("tag").length===2&&!document.querySelector(".gallery-detail-dialog")')
    await wait('window.__gallery.calls.at(-1).tagIds.length===2');assert.equal(await evaluate('new URLSearchParams(location.search).get("category")'),'editorial')
    await navigate('/?q='+encodeURIComponent('午後')+'&category=editorial&tag=warm');await wait('document.querySelector(".gallery-card-link")')
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector(".detail-tags a")')
    assert.equal(await evaluate('new URL(document.querySelector(".detail-tags a").href).searchParams.get("q")'),'午後')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    await navigate('/?category='+category.id+'&tag='+tags[0].id);await showCards(12)
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector(".detail-tags a")')
    assert.deepEqual(await evaluate('new URL(document.querySelector(".detail-tags a[aria-label=篩選標籤：溫暖色調]").href).searchParams.getAll("tag")'),['warm'])
    assert.equal(await evaluate('document.querySelectorAll(".detail-tags [data-selected=true]").length'),2)
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await wait('matchMedia("(prefers-reduced-motion:reduce)").matches&&parseFloat(getComputedStyle(document.querySelector(".gallery-card-caption")).transitionDuration)<.001')
    await evaluate('document.querySelector(".gallery-card-link").focus()');await wait('getComputedStyle(document.querySelector(".gallery-card-caption")).opacity==="1"')
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".gallery-card-caption")).opacity'),'1')
    // CSS matrices may retain subpixel floating-point residue at the end of a transition.
    assert.ok(Math.abs(await evaluate('new DOMMatrix(getComputedStyle(document.querySelector(".gallery-card h2")).transform).m42'))<.01)
    assert.ok(await evaluate('parseFloat(getComputedStyle(document.querySelector(".gallery-card-caption")).transitionDuration)<.001'))
    await command('Emulation.setEmulatedMedia',{features:[]})
  })
  const audioScript = await command('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.__sound={contexts:0,events:[],fail:false,reject:false,suspended:false};
    const param=()=>({value:0,setValueAtTime(v){this.value=v},linearRampToValueAtTime(){},exponentialRampToValueAtTime(v){this.end=v},cancelScheduledValues(){}});
    window.AudioContext=class{
      constructor(){window.__sound.contexts++;if(window.__sound.fail)throw Error('Synthetic audio failure');this.state=window.__sound.suspended?'suspended':'running';this.currentTime=0;this.destination={}}
      createGain(){return{gain:param(),connect(){},disconnect(){}}}
      createOscillator(){const e={frequency:param(),connect(){},disconnect(){},start(t){this.startTime=t},stop(t){this.stopTime=t}};window.__sound.events.push(e);return e}
      resume(){return window.__sound.reject?Promise.reject(Error('Synthetic playback blocked')):Promise.resolve()}
    }
  `})
  await check('Detail sound defaults on, plays only open/close, preserves mute through refresh and does not overlap rapid actions',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true})
    await navigate('/?qa=sound');await showCards(12)
    assert.equal(await evaluate('window.__sound.contexts'),0)
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector("button[aria-label=詳情音效]")')
    assert.equal(await evaluate('document.querySelector("button[aria-label=詳情音效]").getAttribute("aria-pressed")'),'true')
    await wait('window.__sound.events.length===1')
    assert.equal(await evaluate('window.__sound.events[0].frequency.value'),520)
    await wait('document.querySelector(".detail-main-image.is-loaded")');await evaluate('document.querySelector(".detail-image-open").click()');await wait('document.querySelector(".gallery-lightbox")?.matches(":modal")')
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await wait('!document.querySelector(".gallery-lightbox")?.matches(":modal")')
    assert.equal(await evaluate('document.querySelector(".gallery-detail-dialog").matches(":modal")'),true);assert.equal(await evaluate('window.__sound.events.length'),1)
    await evaluate('document.querySelector("button[aria-label=下一則提示詞]").click()');await wait('location.pathname.endsWith("000000000002")')
    assert.equal(await evaluate('window.__sound.events.length'),1)
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")');await wait('window.__sound.events.length===2')
    assert.equal(await evaluate('window.__sound.events[1].frequency.value'),460)
    assert.equal(await evaluate('window.__sound.events[0].stopTime<window.__sound.events[1].startTime'),true)
    await evaluate('history.forward()');await wait('document.querySelector(".gallery-detail-dialog")&&window.__sound.events.length===3')
    assert.equal(await evaluate('window.__sound.events[2].frequency.value'),520)
    await evaluate('history.back()');await wait('!document.querySelector(".gallery-detail-dialog")&&window.__sound.events.length===4')
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector("button[aria-label=詳情音效]")')
    await evaluate('document.querySelector("button[aria-label=詳情音效]").click()')
    const muted=await evaluate('window.__sound.events.length')
    await screenshot('detail-sound-muted-390')
    await click('返回靈感庫');await wait('!document.querySelector(".gallery-detail-dialog")')
    assert.equal(await evaluate('window.__sound.events.length'),muted)
    await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector("button[aria-label=詳情音效]")')
    assert.equal(await evaluate('document.querySelector("button[aria-label=詳情音效]").getAttribute("aria-pressed")'),'false')
    const epoch=await evaluate('performance.timeOrigin');await command('Page.reload');await wait('performance.timeOrigin!=='+epoch+'&&!!document.querySelector("button[aria-label=詳情音效]")')
    assert.equal(await evaluate('window.__sound.contexts'),0)
    assert.equal(await evaluate('document.querySelector("button[aria-label=詳情音效]").getAttribute("aria-pressed")'),'false')
    await evaluate('document.querySelector("button[aria-label=詳情音效]").click()')
    await click('返回靈感庫');await showCards(12)
    assert.equal(await evaluate('window.__sound.events.length'),0)
  })
  await check('blocked or unavailable browser audio never prevents Detail navigation or dismissal',async()=>{
    for(const mode of ['fail','reject']){
      await navigate('/?qa=audio-'+mode);await showCards(12)
      await evaluate('window.__sound.'+mode+'=true;window.__sound.suspended=true')
      await evaluate('document.querySelector(".gallery-card-link").click()');await wait('document.querySelector(".detail-main-image.is-loaded")')
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await wait('!document.querySelector(".gallery-detail-dialog")')
      assert.equal(await evaluate('window.__sound.events.length'),0)
    }
  })
  await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:audioScript.identifier})
  await check('native WebP encoder: five synthetic ratios, idempotence, original hashes, quality and cold-cache loopback measurements',async()=>{
    const proof=await evaluate(`(async()=>{
      const {ensureGalleryThumbnail}=await import('/src/lib/galleryThumbnails.ts')
      const results=[]
      const base64=blob=>new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(blob)})
      for(const [index,[width,height]]of [[2400,1600],[1600,2400],[1800,1800],[320,200],[5000,500]].entries()){
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const c=canvas.getContext('2d')
        const gradient=c.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#cfb28d');gradient.addColorStop(1,'#2f6f64');c.fillStyle=gradient;c.fillRect(0,0,width,height)
        let seed=17;for(let y=0;y<height;y+=24)for(let x=0;x<width;x+=24){seed=(seed*1664525+1013904223)>>>0;c.fillStyle='rgba('+((seed>>>16)%256)+','+((seed>>>8)%256)+','+(seed%256)+',.25)';c.fillRect(x,y,24,24)}
        c.fillStyle='#f7f4ed';c.font=Math.max(16,width/30)+'px serif';c.fillText('Synthetic image '+(index+1)+' · 細節測試',width*.1,height*.5)
        const original=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',1))
        const image={id:'60000000-0000-4000-8000-'+String(index+1).padStart(12,'0'),storage_bucket:'prompt-images-private',storage_path:'synthetic-'+index}
        const objects=new Map([[image.storage_path,original]]);let uploads=0
        const client={storage:{from:()=>({
          download:async path=>objects.has(path)?{data:objects.get(path),error:null}:{data:null,error:{statusCode:'404'}},
          upload:async(path,blob,options)=>{if(options.upsert||objects.has(path))throw Error('Overwrite forbidden');uploads++;objects.set(path,blob);return {data:{path},error:null}}
        })}}
        const before=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await original.arrayBuffer()))).join(',')
        const created=await ensureGalleryThumbnail(client,image),skipped=await ensureGalleryThumbnail(client,image)
        if(created.status!=='created'||skipped.status!=='skipped'||uploads!==1)throw Error('Idempotence failure')
        const thumbnail=[...objects.entries()].find(([key])=>key!==image.storage_path)[1]
        const decoded=await createImageBitmap(thumbnail),expected=Math.min(1,960/Math.max(width,height))
        if(decoded.width!==Math.round(width*expected)||decoded.height!==Math.round(height*expected))throw Error('Crop/upscale/dimensions failure')
        const reference=document.createElement('canvas');reference.width=decoded.width;reference.height=decoded.height;const rc=reference.getContext('2d');rc.drawImage(canvas,0,0,reference.width,reference.height);const pixels=rc.getImageData(0,0,reference.width,reference.height).data
        rc.drawImage(decoded,0,0);const compressed=rc.getImageData(0,0,reference.width,reference.height).data;let error=0,samples=0
        for(let y=5;y<reference.height;y+=13)for(let x=5;x<reference.width;x+=13)for(let channel=0;channel<3;channel++){const at=(y*reference.width+x)*4+channel;error+=Math.abs(pixels[at]-compressed[at]);samples++}
        const meanError=error/samples;if(meanError>22)throw Error('Excessive synthetic image error: '+meanError)
        const after=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await objects.get(image.storage_path).arrayBuffer()))).join(',')
        if(before!==after)throw Error('Original changed')
        results.push({index,width,height,thumbnailWidth:decoded.width,thumbnailHeight:decoded.height,originalBytes:original.size,thumbnailBytes:thumbnail.size,meanAbsoluteChannelError:meanError,original:await base64(original),thumbnail:await base64(thumbnail)})
        decoded.close()
      }
      return results
    })()`)
    for(const row of proof){
      thumbnailProof.set('/__thumbnail-proof/'+row.index+'/original.jpg',{type:'image/jpeg',bytes:Buffer.from(row.original,'base64')})
      thumbnailProof.set('/__thumbnail-proof/'+row.index+'/thumbnail.webp',{type:'image/webp',bytes:Buffer.from(row.thumbnail,'base64')})
    }
    await command('Network.enable');await command('Network.setCacheDisabled',{cacheDisabled:true})
    const measure=variant=>evaluate(`(async()=>{
      performance.clearResourceTimings();const start=performance.now()
      await Promise.all([0,1,2,3,4].map(index=>new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve();image.onerror=()=>reject(Error('Loopback image failed'));image.src='/__thumbnail-proof/'+index+'/${variant}'})))
      const finishMs=performance.now()-start
      const entries=performance.getEntriesByType('resource').filter(e=>e.name.includes('/__thumbnail-proof/'))
      return {finishMs,transferredBytes:entries.reduce((n,e)=>n+e.transferSize,0),requests:entries.length}
    })()`)
    const before=await measure('original.jpg'),after=await measure('thumbnail.webp')
    assert.equal(before.requests,5);assert.equal(after.requests,5)
    await evaluate(`(()=>{document.getElementById('root').style.display='none';const section=document.createElement('section');section.style='padding:16px;background:#f7f4ed;color:#1f1d19';section.innerHTML='<h1>Synthetic originals / 960px WebP · quality 80</h1>'+${JSON.stringify(proof.map(({original,thumbnail,...row})=>row))}.map(row=>'<div style="display:grid;grid-template-columns:1fr 1fr;gap:20px;border-bottom:1px solid #ccc;padding:8px"><figure style="margin:0"><figcaption>'+row.width+'×'+row.height+' · '+row.originalBytes+' bytes</figcaption><img style="width:100%;height:145px;object-fit:contain" src="/__thumbnail-proof/'+row.index+'/original.jpg"></figure><figure style="margin:0"><figcaption>'+row.thumbnailWidth+'×'+row.thumbnailHeight+' · '+row.thumbnailBytes+' bytes</figcaption><img style="width:100%;height:145px;object-fit:contain" src="/__thumbnail-proof/'+row.index+'/thumbnail.webp"></figure></div>').join('');document.body.append(section);window.scrollTo(0,0)})()`)
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1200,deviceScaleFactor:1,mobile:false})
    await evaluate('Promise.all([...document.querySelectorAll("section img")].map(i=>i.decode()))')
    await screenshot('thumbnail-quality')
    const report={kind:'Synthetic JPEG originals; actual browser WebP encoding; loopback HTTP only, NOT Supabase/Production',images:proof.map(({original,thumbnail,...row})=>row),originalBytes:proof.reduce((n,r)=>n+r.originalBytes,0),thumbnailBytes:proof.reduce((n,r)=>n+r.thumbnailBytes,0),coldCacheLoopback:{before,after}}
    await writeFile(join(screenshots,'thumbnail-measurements.json'),JSON.stringify(report,null,2))
    console.log('SYNTHETIC THUMBNAILS',JSON.stringify({originalBytes:report.originalBytes,thumbnailBytes:report.thumbnailBytes,before,after}))
  })
  assert.deepEqual(errors, [])
  await writeFile(join(screenshots, 'browser-results.json'), JSON.stringify({ pass: count, fail: 0, results, errors }, null, 2))
  console.log('Gallery browser QA: ' + count + ' passed; screenshots: ' + screenshots)
} finally {
  clearTimeout(timeout)
  socket?.close(); browser?.kill()
  await server.close()
}
