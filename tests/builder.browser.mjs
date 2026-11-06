// Fresh-profile, dependency-free Edge checks. Requires an explicitly offline mock server.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
const base = process.argv[2] || 'http://127.0.0.1:5173'
const profile = await mkdtemp(join(tmpdir(), 'builder-006-'))
const out = process.env.MODULE_SCREENSHOT_DIR || profile
const browser = spawn(process.env.MODULE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'], { windowsHide:true, stdio:['ignore','ignore','pipe'] })
let socket, nextId = 0, count = 0
const pending = new Map(), errors = [], results = []
const timer = setTimeout(() => { browser.kill(); throw Error('Builder browser checks timed out') }, 120000)
try {
  const endpoint = await new Promise((resolve,reject) => { let output=''; browser.stderr.on('data',data=>{output+=data;const m=output.match(/DevTools listening on (ws:\/\/\S+)/);if(m)resolve(m[1])}); browser.on('error',reject) })
  socket = new WebSocket(endpoint); await once(socket,'open')
  const send = (method,params={},sessionId) => new Promise((resolve,reject)=>{const id=++nextId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))})
  socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p?.reject(Error(m.error.message)):p?.resolve(m.result)}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);if(m.method==='Fetch.requestPaused'){const local=m.params.request.url.startsWith(base+'/');void send(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:m.params.requestId,...(local?{}:{errorReason:'BlockedByClient'})},m.sessionId)}})
  const {targetId}=await send('Target.createTarget',{url:'about:blank'}),{sessionId}=await send('Target.attachToTarget',{targetId,flatten:true})
  const command=(method,params={})=>send(method,params,sessionId)
  await command('Fetch.enable',{patterns:[{urlPattern:'http*'}]});await command('Runtime.enable');await command('Page.enable');await command('Page.bringToFront')
  const evaluate=async expression=>{const r=await command('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value}
  const inPage=(fn,...args)=>evaluate('('+fn.toString()+')('+args.map(x=>JSON.stringify(x)).join(',')+')')
  const wait=async expression=>{for(let i=0;i<200;i++){if(await evaluate('Boolean('+expression+')'))return;await new Promise(r=>setTimeout(r,30))}throw Error('Wait failed: '+expression)}
  const check=async(name,fn)=>{await fn();count++;results.push(name);console.log('PASS '+name)}
  const click=async selector=>{await inPage(s=>document.querySelector(s)?.scrollIntoView({block:'center'}),selector);await new Promise(r=>setTimeout(r,60));const r=await inPage(s=>{const n=document.querySelector(s),b=n.getBoundingClientRect();if(!b.width||!b.height)throw Error('Hidden '+s);return{x:b.x+b.width/2,y:b.y+b.height/2}},selector);await command('Input.dispatchMouseEvent',{type:'mousePressed',...r,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',...r,button:'left',clickCount:1})}
  const shot=async name=>{await evaluate('document.fonts.ready');await new Promise(r=>setTimeout(r,240));const r=await command('Page.captureScreenshot',{format:'png'});await writeFile(join(out,name+'.png'),Buffer.from(r.data,'base64'))}
  const viewport=async(width,height=1000)=>{await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<1024});await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')}
  await viewport(1280)
  await command('Page.navigate',{url:base+'/modules'});await wait("document.querySelectorAll('article').length===12")
  await inPage(async()=>{
    const {mockModules}=await import('/src/mocks/modules.ts');window.__fixtureModules=mockModules;
    const {publicModules}=await import('/src/lib/publicModules.ts');window.__builderApi=publicModules;
    window.__originalDetail=publicModules.detail;window.__originalImages=publicModules.images;
    sessionStorage.setItem('module-builder-selection-v1',JSON.stringify([mockModules[0].id,mockModules[1].id,mockModules[2].id,mockModules[8].id]));
  })
  await command('Page.navigate',{url:base+'/modules/builder'})
  await wait("document.querySelectorAll('.builder-card').length===4 && document.querySelectorAll('textarea').length===4")
  await check('archive chrome, four collapsed cards and natural-ratio thumbnails',async()=>{
    assert.equal(await evaluate("!!document.querySelector('.archive-sidebar a[aria-current][href=\"/modules/builder\"]')"),true)
    assert.equal(await evaluate("[...document.querySelectorAll('.builder-disclosure')].every(b=>b.getAttribute('aria-expanded')==='false')"),true)
    await wait("[...document.querySelectorAll('.builder-thumbnail img')].every(i=>i.complete&&i.naturalWidth)")
    assert.equal(await evaluate("document.querySelectorAll('.builder-thumbnail').length"),3)
    assert.equal(await evaluate("!document.querySelectorAll('.builder-card')[3].querySelector('img,.builder-thumbnail')"),true)
    assert.equal(await evaluate("[...document.querySelectorAll('.builder-thumbnail img')].every(i=>getComputedStyle(i).objectFit==='contain')"),true)
    assert.equal(await inPage(()=>document.querySelector('pre').textContent===[...document.querySelectorAll('textarea')].map(e=>e.value).join('\n\n---\n\n')),true)
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
  })
  await shot('builder-desktop-collapsed-1280')

  const editText = async (selector, value) => inPage((s,text)=>{const node=document.querySelector(s);Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(node,text);node.dispatchEvent(new Event('input',{bubbles:true}))},selector,value)
  const keys = async (key,code=key) => {await command('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:key==='Enter'?13:key==='Escape'?27:key===' '?32:undefined,text:key==='Enter'?'\r':undefined});await command('Input.dispatchKeyEvent',{type:'keyUp',key,code})}
  const ids = () => inPage(()=>[...document.querySelectorAll('[data-builder-id]')].map(e=>e.dataset.builderId))
  const exact = () => inPage(()=>document.querySelector('pre').textContent===[...document.querySelectorAll('textarea')].map(e=>e.value).join('\n\n---\n\n'))
  const draft = '  自訂中文\n\n保留空白與換行。\nA precise, quiet portrait.  '
  await check('independent disclosure preserves mounted editors, exact drafts and separators',async()=>{
    await click('.builder-card:nth-child(1) .builder-disclosure');await click('.builder-card:nth-child(2) .builder-disclosure')
    await inPage(()=>{window.__builderEditor=document.querySelector('textarea');window.__builderThumbnailNodes=[...document.querySelectorAll('.builder-thumbnail img')];window.__builderLoads=0;window.__builderThumbnailNodes.forEach(i=>i.addEventListener('load',()=>window.__builderLoads++));window.__builderLife={}})
    await editText('textarea',draft);assert.equal(await exact(),true)
    await click('.builder-card:nth-child(1) .builder-disclosure');await click('.builder-card:nth-child(2) .builder-disclosure')
    assert.equal(await evaluate('window.__builderEditor===document.querySelector("textarea")'),true)
    assert.equal(await evaluate('document.querySelector("textarea").value'),draft)
    await click('.builder-card:nth-child(1) .builder-disclosure')
    await shot('builder-desktop-expanded-1280')
  })
  await check('full Copy, individual Copy and deliberate empty edits preserve every character',async()=>{
    await inPage(()=>Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__builderCopied=text}}))
    await click('.builder-preview-heading .builder-copy');assert.equal(await evaluate('window.__builderCopied'),await evaluate('document.querySelector("pre").textContent'))
    await click('.builder-card:first-child .builder-editor-tools button');assert.equal(await evaluate('window.__builderCopied'),draft)
    await editText('textarea','');await click('.builder-card:first-child .builder-editor-tools button');assert.equal(await evaluate('window.__builderCopied'),'')
    await editText('textarea',draft);await click('.builder-card:first-child .builder-disclosure')
    assert.equal(await exact(),true)
  })
  await check('keyboard reordering keeps focus, editor/image identity and edited text',async()=>{
    const before=await ids();await inPage(()=>document.querySelector('.builder-card:first-child button[aria-label^="下移"]').focus());await keys('Enter')
    await wait('document.querySelectorAll("textarea")[1]===window.__builderEditor')
    assert.deepEqual(await ids(),[before[1],before[0],...before.slice(2)])
    assert.equal(await evaluate('document.activeElement.getAttribute("aria-label").startsWith("下移")'),true)
    assert.equal(await exact(),true);assert.equal(await evaluate('window.__builderLoads'),0)
  })
  const pinList=()=>inPage(()=>window.scrollTo(0,document.querySelector('.builder-card-list').getBoundingClientRect().top+scrollY-130))
  const bounds = selector => inPage(s=>{const r=document.querySelector(s).getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,top:r.top,bottom:r.bottom}},selector)
  await check('mouse handle dragging inserts at the intended position without remounting images/editors',async()=>{
    await pinList();const before=await ids(),start=await bounds('.builder-card:first-child .builder-drag-handle'),end=await bounds('.builder-card:nth-child(3)')
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x:start.x,y:start.y,button:'left',clickCount:1})
    for(let n=1;n<=8;n++){await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:start.x,y:start.y+(end.y+20-start.y)*n/8,button:'left',buttons:1});await new Promise(r=>setTimeout(r,20))}
    await wait('!!document.querySelector(".builder-insertion")');const held=await bounds('.is-dragging .builder-drag-handle');assert.ok(Math.abs(held.y-(end.y+20))<4,'drag handle must remain under the pointer during an interrupted reorder');await shot('builder-drag-desktop')
    await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:start.x,y:end.y+20,button:'left',clickCount:1})
    await wait('!document.querySelector(".is-dragging")')
    assert.deepEqual(await ids(),[before[1],before[2],before[0],...before.slice(3)])
    assert.equal(await inPage(()=>window.__builderThumbnailNodes.every(node=>node.isConnected)),true);assert.equal(await evaluate('window.__builderLoads'),0);assert.equal(await exact(),true)
  })
  await check('touch handle dragging and long-list autoscroll work; Escape cancels without reordering',async()=>{
    await viewport(390,844);await command('Emulation.setTouchEmulationEnabled',{enabled:true});await pinList();const before=await ids(),start=await bounds('.builder-card:first-child .builder-drag-handle'),end=await bounds('.builder-card:nth-child(2)')
    await command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:start.x,y:start.y,id:1}]})
    for(let n=1;n<=8;n++){await command('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x,y:start.y+(end.y+20-start.y)*n/8,id:1}]});await new Promise(r=>setTimeout(r,25))}
    await wait('!!document.querySelector(".builder-insertion")');await shot('builder-drag-touch-390');await command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await wait('!document.querySelector(".is-dragging")')
    assert.deepEqual(await ids(),[before[1],before[0],...before.slice(2)]);assert.equal(await exact(),true)
    await command('Emulation.setTouchEmulationEnabled',{enabled:false});await viewport(1280,640);await new Promise(r=>setTimeout(r,220));await pinList();const original=await ids(),handle=await bounds('.builder-card:first-child .builder-drag-handle'),scrollBefore=await evaluate('scrollY')
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x:handle.x,y:handle.y,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseMoved',x:handle.x,y:610,button:'left',buttons:1});await new Promise(r=>setTimeout(r,400))
    assert.ok(await evaluate('scrollY')>scrollBefore+30,JSON.stringify(await inPage(before=>({before,after:scrollY,drag:!!document.querySelector('.is-dragging'),handle:document.querySelector('.builder-drag-handle').getBoundingClientRect().toJSON(),max:document.documentElement.scrollHeight-innerHeight}),scrollBefore)));await keys('Escape');await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:handle.x,y:610,button:'left',clickCount:1});assert.deepEqual(await ids(),original)
    const stopped=await evaluate('scrollY');await new Promise(r=>setTimeout(r,150));assert.equal(await evaluate('scrollY'),stopped)
    await viewport(1280)
  })
  await check('image viewer is independent, modal, supports all references and restores thumbnail focus',async()=>{
    const selector='[data-builder-id="00000000-0000-4000-8000-000000000001"] .builder-thumbnail-open'
    const order=await ids(),drafts=await inPage(()=>[...document.querySelectorAll('textarea')].map(e=>e.value))
    await click(selector);await wait('!!document.querySelector(".builder-image-viewer:modal")')
    await wait('document.querySelector(".builder-image-viewer .module-visual-image")?.dataset.ready==="true"')
    assert.equal(await evaluate('document.querySelectorAll(".builder-image-viewer .module-reference-choices button").length'),5)
    await click('.builder-image-viewer .module-reference-choices button:nth-child(2)');await wait('document.querySelector(".builder-image-viewer .module-reference-choices button:nth-child(2)").getAttribute("aria-pressed")==="true"')
    await keys('Tab');assert.equal(await evaluate('document.querySelector("dialog").contains(document.activeElement)||document.activeElement===document.body'),true)
    await shot('builder-image-viewer-1280');await keys('Escape');await wait('!document.querySelector(".builder-image-viewer")')
    assert.equal(await inPage(s=>document.activeElement===document.querySelector(s),selector),true);assert.deepEqual(await ids(),order);assert.deepEqual(await inPage(()=>[...document.querySelectorAll('textarea')].map(e=>e.value)),drafts)
  })
  await check('signing refresh does not reload cards, recreate thumbnail nodes or discard edits',async()=>{
    await inPage(async()=>{const{publicModules}=await import('/src/lib/publicModules.ts');window.__builderApi=publicModules;window.__baseDetail=publicModules.detail;window.__signRequests=0;publicModules.detail=async(...args)=>{window.__signRequests++;const r=await window.__baseDetail(...args);return{...r,data:{...r.data,module_images:r.data.module_images.map(i=>({...i,url:i.url+'#renewed',thumbnail_url:i.thumbnail_url+'#renewed'}))}}};Object.defineProperty(document,'visibilityState',{configurable:true,value:'visible'});window.dispatchEvent(new Event('focus'))})
    await wait('window.__signRequests>=4');assert.equal(await evaluate('window.__builderLoads'),0);assert.equal(await evaluate('!!window.__builderLife'),true)
    assert.equal(await inPage(()=>window.__builderThumbnailNodes.every(node=>node.isConnected)),true);assert.equal(await exact(),true)
    await inPage(()=>{window.__builderApi.detail=window.__baseDetail})
  })
  await check('mobile tab keyboard navigation preserves values and selection/order remains IDs only',async()=>{
    await viewport(390,844);const before=await ids(),values=await inPage(()=>[...document.querySelectorAll('textarea')].map(n=>n.value))
    await inPage(()=>document.querySelector('#builder-tab-edit').focus());await keys('End')
    assert.equal(await evaluate('document.activeElement.id'), 'builder-tab-preview');assert.equal(await evaluate('document.querySelector("#builder-tab-preview").getAttribute("aria-selected")'),'true')
    await keys('Home');assert.equal(await evaluate('document.activeElement.id'),'builder-tab-edit');assert.deepEqual(await ids(),before)
    assert.deepEqual(await inPage(()=>[...document.querySelectorAll('textarea')].map(n=>n.value)),values)
    assert.deepEqual(await inPage(()=>JSON.parse(sessionStorage.getItem('module-builder-selection-v1'))),before)
    assert.equal(await inPage(async()=>{const{mockModules}=await import('/src/mocks/modules.ts');return mockModules[0].content.startsWith('  山林旅人\n\n')&&!mockModules[0].content.includes('自訂中文')}),true)
  })
  for(const width of [320,390,820,1280,1728]) {
    await check('responsive layout, mobile view/cursor state and sticky clearance at '+width+'px',async()=>{
      await viewport(width,width<1024?844:1000);await evaluate('window.scrollTo(0,0)')
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
      if(width<1024){
        await click('#builder-tab-edit');await click('.builder-card:first-child .builder-disclosure');await editText('textarea','  Mobile draft\n\n這是保留換行的內容。  ')
        await inPage(()=>{window.__mobileEditor=document.querySelector('textarea');window.__mobileEditor.setSelectionRange(3,9)})
        await shot('builder-mobile-edit-expanded-'+width)
        await click('#builder-tab-preview');await evaluate('window.scrollTo(0,0)');assert.equal(await exact(),true)
        await shot('builder-mobile-preview-'+width)
        await click('#builder-tab-edit');assert.equal(await evaluate('document.querySelector("textarea")===window.__mobileEditor && window.__mobileEditor.selectionStart===3 && window.__mobileEditor.selectionEnd===9'),true)
        await click('.builder-card:first-child .builder-disclosure');await evaluate('window.scrollTo(0,0)')
        await shot('builder-mobile-edit-collapsed-'+width)
        await inPage(()=>document.querySelector('.builder-card:last-child .builder-disclosure').focus());await keys('Enter')
        await inPage(()=>document.querySelector('.builder-card:last-child textarea')?.focus());await inPage(()=>document.activeElement.scrollIntoView({block:'nearest'}))
        const geometry=await inPage(()=>({field:document.activeElement.getBoundingClientRect().toJSON(),bar:document.querySelector('.builder-mobile-bar').getBoundingClientRect().toJSON(),tabs:document.querySelector('.builder-tabs').getBoundingClientRect().toJSON(),header:document.querySelector('.site-header').getBoundingClientRect().toJSON()}))
        assert.ok(geometry.field.bottom<=geometry.bar.top+1);assert.ok(geometry.tabs.top>=geometry.header.bottom-1)
        await click('.builder-card:last-child .builder-disclosure')
      }else{assert.notEqual(await evaluate('getComputedStyle(document.querySelector("#builder-panel-edit")).display'),'none');assert.notEqual(await evaluate('getComputedStyle(document.querySelector("#builder-panel-preview")).display'),'none');await shot('builder-desktop-'+width)}
    })
  }
  await check('four actual theme controls apply cohesive Builder surfaces',async()=>{
    await viewport(1280);await evaluate('window.scrollTo(0,0)')
    for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){
      await click('button[aria-label="網站配色"]');await click('button[data-palette="'+theme+'"]');await wait('document.documentElement.dataset.theme==="'+theme+'"')
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true);await shot('builder-theme-'+theme)
    }
    await click('button[aria-label="網站配色"]');await click('button[data-palette="editorial"]')
  })
  await check('long unbroken names, image failure/retry and reduced motion remain usable',async()=>{
    await viewport(320,844)
    await inPage(async()=>{const{mockModules}=await import('/src/mocks/modules.ts');window.__fixtureName=mockModules[0].name;mockModules[0].name='VeryLongUnbrokenModuleTitle'.repeat(12)})
    await click('.builder-card:first-child .builder-disclosure');await editText('textarea','Long title layout trigger')
    assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
    await inPage(async()=>{const{mockModules}=await import('/src/mocks/modules.ts');mockModules[0].name=window.__fixtureName});await editText('textarea',draft);await click('.builder-card:first-child .builder-disclosure')
    await inPage(()=>{window.__imageBeforeFailure=window.__builderApi.detail;window.__badImageCalls=0;window.__builderApi.detail=async(...args)=>{window.__badImageCalls++;const r=await window.__imageBeforeFailure(...args);return{...r,data:{...r.data,module_images:r.data.module_images.map(i=>({...i,thumbnail_url:location.origin+'/__builder_missing.webp'}))}}};window.dispatchEvent(new Event('focus'))})
    await wait('window.__badImageCalls>=4');await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
    await inPage(()=>document.querySelector('.builder-thumbnail img').dispatchEvent(new Event('error')))
    await wait('!!document.querySelector(".builder-thumbnail .module-image-error button")');await shot('builder-image-retry-320')
    await inPage(()=>{window.__builderApi.detail=window.__imageBeforeFailure});await new Promise(r=>setTimeout(r,5100));await click('.builder-thumbnail .module-image-error button');await wait('document.querySelector(".builder-thumbnail .module-visual-image")?.dataset.ready==="true"')
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await click('.builder-card:first-child .builder-disclosure')
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".builder-editor:not([hidden])")).animationName'),'none')
    await shot('builder-reduced-motion-320');await click('.builder-card:first-child .builder-disclosure');await inPage(()=>document.querySelector('.builder-card:first-child button[aria-label^=下移]').focus());await keys('Enter');assert.equal(await inPage(()=>[...document.querySelectorAll('.builder-card')].every(n=>!n.getAnimations().some(a=>a.playState==='running'))),true);await command('Emulation.setEmulatedMedia',{features:[]})
  })
  await check('unavailable modules block full Copy and removal cannot trigger disclosure or a viewer',async()=>{
    await new Promise(r=>setTimeout(r,5100));await click('.builder-thumbnail-open');await wait('!!document.querySelector(".builder-image-viewer")');
    await inPage(async()=>{const{publicModules}=await import('/src/lib/publicModules.ts'),{PublicModuleError}=await import('/src/lib/publicModuleApi.ts');window.__safeDetail=publicModules.detail;publicModules.detail=async()=>{throw new PublicModuleError('Synthetic unavailable',404)};window.dispatchEvent(new Event('focus'))})
    await wait('document.body.textContent.includes("模組已刪除、取消發佈或無法存取，不會加入組合。")')
    assert.equal(await evaluate('[...document.querySelectorAll(".builder-copy")].every(b=>b.disabled)'),true)
    assert.equal(await evaluate('!document.querySelector(".builder-card img") && !document.querySelector(".builder-image-viewer")'),true)
    const before=(await ids()).length;await click('.builder-card:first-child .builder-remove');assert.equal((await ids()).length,before-1);assert.equal(await evaluate('!document.querySelector("dialog")'),true);await evaluate('new Promise(r=>requestAnimationFrame(r))');assert.equal(await evaluate('document.activeElement.classList.contains("builder-disclosure")'),true)
    await inPage(()=>{window.__builderApi.detail=window.__safeDetail})
  })
  await check('empty Builder has a clear Library action and preserves ID-only restoration semantics',async()=>{
    while((await ids()).length)await click('.builder-card:first-child .builder-remove')
    assert.equal(await evaluate('document.querySelector(".builder-empty a").getAttribute("href")'),'/modules')
    assert.equal(await evaluate('sessionStorage.getItem("module-builder-selection-v1")'),'[]')
    await shot('builder-empty-320');assert.equal(await evaluate('document.activeElement===document.querySelector(".builder-empty a")'),true);assert.deepEqual(errors,[])
  })
  await writeFile(join(out,'browser-results.json'),JSON.stringify({pass:count,results,errors},null,2))
} finally {clearTimeout(timer);socket?.close();browser.kill()}
