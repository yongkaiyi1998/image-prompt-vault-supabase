// Fresh-profile, dependency-free Edge checks. Requires an explicitly offline mock server.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
if (!process.argv[2] || !process.argv[3]) throw Error('Run via tests/admin.fixtures.mjs with an external evidence directory')
const base = process.argv[2]
if (new URL(base).hostname !== '127.0.0.1') throw Error('Only the loopback fixture server is permitted')
const profile = await mkdtemp(join(process.argv[3] || tmpdir(), 'browser-profile-'))
const out = process.argv[3] || profile
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new','--disable-gpu','--disable-background-networking','--no-first-run','--no-default-browser-check','--remote-debugging-port=0','--user-data-dir='+profile,'about:blank'], { windowsHide:true, env:{SystemRoot:'C:/Windows',TEMP:profile,TMP:profile,PATH:'C:/Windows/System32'}, stdio:['ignore','ignore','pipe'] })
let socket, nextId = 0, count = 0
const pending = new Map(), errors = [], results = []
const timer = setTimeout(() => { browser.kill(); throw Error('Admin list checks timed out') }, 90000)
try {
  const endpoint = await new Promise((resolve,reject) => { let output=''; browser.stderr.on('data',data=>{output+=data;const m=output.match(/DevTools listening on (ws:\/\/\S+)/);if(m)resolve(m[1])}); browser.on('error',reject);browser.on('exit',code=>reject(Error('Test browser exited '+code+': '+output))) })
  socket = new WebSocket(endpoint); await once(socket,'open')
  const send = (method,params={},sessionId) => new Promise((resolve,reject)=>{const id=++nextId;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,...(sessionId?{sessionId}:{})}))})
  socket.addEventListener('message',event=>{const m=JSON.parse(event.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p?.reject(Error(m.error.message)):p?.resolve(m.result)}if(m.method==='Page.javascriptDialogOpening'){void send('Page.handleJavaScriptDialog',{accept:true},m.sessionId)}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);if(m.method==='Fetch.requestPaused'){const local=m.params.request.url.startsWith(base+'/');void send(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:m.params.requestId,...(local?{}:{errorReason:'BlockedByClient'})},m.sessionId)}})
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
  const type=async(selector,value)=>inPage((s,v)=>{const n=document.querySelector(s),proto=n.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:n.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(n,v);n.dispatchEvent(new Event(n.tagName==='SELECT'?'change':'input',{bubbles:true}))},selector,value)
  const textClick=async(text)=>{const selector=await inPage(t=>{const n=[...document.querySelectorAll('button,a,summary')].find(n=>n.textContent.trim()===t);if(!n)throw Error('Missing control '+t);n.setAttribute('data-test-click','yes');return '[data-test-click="yes"]'},text);await click(selector);await evaluate('document.querySelector("[data-test-click]")?.removeAttribute("data-test-click")')}
  const filter=async(caption,choice)=>{await textClick(caption);await wait("document.querySelector('.admin-filters dialog:modal')");await inPage(t=>{const node=[...document.querySelectorAll('.admin-filters dialog button')].find(n=>n.textContent.trim()===t);if(!node)throw Error('Missing filter option '+t);node.click()},choice);await wait("!document.querySelector('.admin-filters dialog')")}
  const go=async(path,ready)=>{await command('Page.navigate',{url:base+path});await wait(ready);await inPage(()=>{window.__confirmMessages=[];window.__confirmResult=true;window.confirm=message=>{window.__confirmMessages.push(message);return window.__confirmResult}})}
  const overflow=async()=>assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
  await viewport(1280,960);await go('/admin',"document.querySelector('#email')")
  await type('#email','admin@example.invalid');await type('#password','synthetic-only');await textClick('登入');await wait("document.querySelectorAll('.admin-list-row').length===12")
  for(const width of [320,427,1280])for(const [path,name] of [['/admin','prompt'],['/admin/modules','module']])await check(width+'px '+name+' compact rows, 64x80 contained images, fallback, long titles and 44px actions',async()=>{
    await viewport(width,960);await go(path,"document.querySelectorAll('.admin-list-row').length===12")
    await wait("[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>n.naturalWidth>0&&getComputedStyle(n).opacity==='1')")
    const metrics=await inPage(()=>[...document.querySelectorAll('.admin-list-row')].slice(0,4).map(row=>{const thumb=row.querySelector('.admin-list-thumbnail').getBoundingClientRect(),identity=row.querySelector('.admin-list-identity').getBoundingClientRect(),actions=row.querySelector('.admin-row-actions').getBoundingClientRect();return{thumb:thumb.toJSON(),identity:identity.toJSON(),actions:actions.toJSON(),row:row.getBoundingClientRect().toJSON(),targets:[...row.querySelectorAll('.admin-row-actions :is(a,button)')].map(n=>({rect:n.getBoundingClientRect().toJSON(),name:n.getAttribute('aria-label'),title:n.title}))}}))
    for(const m of metrics){assert.equal(m.thumb.width,64);assert.equal(m.thumb.height,80);assert(m.thumb.right<=m.identity.left);assert(m.identity.right<=m.actions.left);assert(m.actions.top>=m.row.top&&m.actions.bottom<=m.row.bottom);assert(m.row.height<=125);for(const t of m.targets){assert(t.rect.width>=44&&t.rect.height>=44);assert(t.name&&t.title)}}
    assert.equal(await inPage(()=>[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>getComputedStyle(n).objectFit==='contain')),true)
    assert.equal(await evaluate("!!document.querySelector('.admin-list-row:nth-child(4) .admin-thumbnail-empty[aria-label=\"無參考圖片\"]')"),true)
    await inPage(()=>{const nodes=document.querySelectorAll('.admin-row-title');nodes[0].textContent='午後窗邊的光影練習 · Natural light portrait study';const original=nodes[1].textContent;nodes[1].textContent='LongUnbrokenEnglishTitle'.repeat(12);window.__listImageNodes=[...document.querySelectorAll('.admin-list-thumbnail img')];window.__privateReads=window.__adminFixture.calls.filter(c=>c.kind==='private-image').length;window.__secondTitle=original})
    await overflow();assert.equal(await inPage(()=>[...document.querySelectorAll('.admin-row-title')].slice(0,2).every(n=>n.getBoundingClientRect().height<=parseFloat(getComputedStyle(n).lineHeight)*2+1)),true)
    assert.equal(await evaluate("document.querySelectorAll('.admin-list-row:first-child .admin-status').length"),1)
    await inPage(()=>document.querySelectorAll('.admin-row-title')[1].textContent=window.__secondTitle)
    if(width===427)await shot(name==='prompt'?'01-mobile-prompt-427':'02-mobile-module-427')
  })
  await check('all four theme controls preserve list image nodes, request count and readable overflow-free geometry',async()=>{
    for(const path of ['/admin','/admin/modules']){
      await go(path,"document.querySelectorAll('.admin-list-row').length===12");await wait("[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>n.naturalWidth>0&&getComputedStyle(n).opacity==='1')");await inPage(()=>{window.__listImageNodes=[...document.querySelectorAll('.admin-list-thumbnail img')];window.__privateReads=window.__adminFixture.calls.filter(c=>c.kind==='private-image').length})
      for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="'+theme+'"]');await wait("!document.querySelector('.archive-theme-dialog')");assert.equal(await evaluate('document.documentElement.dataset.theme'),theme);await overflow()}
      assert.equal(await inPage(()=>window.__listImageNodes.every((node,i)=>node===document.querySelectorAll('.admin-list-thumbnail img')[i])),true);assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='private-image').length"),await evaluate('window.__privateReads'))
    }
  })
  await check('list image error and explicit retry remain visible and recover inside enlarged preview geometry',async()=>{
    for(const path of ['/admin','/admin/modules']){
      await go(path,"document.querySelectorAll('.admin-list-row').length===12");await wait("document.querySelector('.admin-list-thumbnail img')?.naturalWidth>0")
      await inPage(()=>document.querySelector('.admin-list-thumbnail img').dispatchEvent(new Event('error')))
      const retry=path==='/admin'?'.admin-list-row:first-child .detail-image-retry':'.admin-list-row:first-child [aria-label="重試圖片"]';await wait('document.querySelector('+JSON.stringify(retry)+')');await click(retry);await wait("document.querySelector('.admin-list-row:first-child img')?.classList.contains('is-loaded')");await overflow()
    }
  })
  await check('search/filter smoke plus Edit navigation and Delete confirmation still operate with synthetic data',async()=>{
    await viewport(427,960);await go('/admin',"document.querySelectorAll('.admin-list-row').length===12")
    await type('[aria-label="搜尋管理提示詞"]','午後');await wait("document.querySelectorAll('.admin-list-row').length===1");await click('[aria-label="清除搜尋"]');await wait("document.querySelectorAll('.admin-list-row').length===12");await filter('全部狀態','私密');await wait("document.querySelectorAll('.admin-list-row').length===4");await textClick('清除篩選');await wait("document.querySelectorAll('.admin-list-row').length===12")
    await click('.admin-row-actions a');await wait("location.pathname==='/admin/prompts/p0/edit'");await go('/admin',"document.querySelectorAll('.admin-list-row').length===12");await inPage(()=>window.__confirmResult=false);await click('.admin-row-actions button');assert.equal(await evaluate("window.__adminFixture.calls.some(c=>c.kind==='delete_gallery_prompt')"),false);await inPage(()=>window.__confirmResult=true);await click('.admin-row-actions button');await wait("window.__adminFixture.calls.some(c=>c.kind==='delete_gallery_prompt')")
    await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await filter('全部類型','場景');await wait("document.querySelectorAll('.admin-list-row').length===4");await textClick('清除篩選');await wait("document.querySelectorAll('.admin-list-row').length===12");await click('.admin-row-actions a');await wait("location.pathname==='/admin/modules/m0/edit'");await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await inPage(()=>window.__confirmResult=false);await click('.admin-delete');assert.equal(await evaluate("window.__adminFixture.calls.some(c=>c.method==='DELETE')"),false);await inPage(()=>window.__confirmResult=true);await click('.admin-delete');await wait("window.__adminFixture.calls.some(c=>c.method==='DELETE')");assert.deepEqual(errors,[])
  })
  await writeFile(join(out,'list-results.json'),JSON.stringify({pass:count,results,errors},null,2))
}finally{clearTimeout(timer);socket?.close();browser.kill()}
