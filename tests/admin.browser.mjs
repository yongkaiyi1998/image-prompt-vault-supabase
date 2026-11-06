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
const timer = setTimeout(() => { browser.kill(); throw Error('Admin browser checks timed out') }, 180000)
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
  const check=async(name,fn)=>{try{await fn();count++;results.push(name);console.log('PASS '+name)}catch(error){await shot('failure').catch(()=>{});await writeFile(join(out,'browser-results.json'),JSON.stringify({pass:count,fail:1,results,failedTest:name,error:String(error.stack??error),errors},null,2));throw error}}
  const click=async selector=>{await inPage(s=>document.querySelector(s)?.scrollIntoView({block:'center'}),selector);await new Promise(r=>setTimeout(r,60));const r=await inPage(s=>{const n=document.querySelector(s),b=n.getBoundingClientRect();if(!b.width||!b.height)throw Error('Hidden '+s);return{x:b.x+b.width/2,y:b.y+b.height/2}},selector);await command('Input.dispatchMouseEvent',{type:'mousePressed',...r,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',...r,button:'left',clickCount:1})}
  const shot=async name=>{await evaluate('document.fonts.ready');await new Promise(r=>setTimeout(r,240));const r=await command('Page.captureScreenshot',{format:'png'});await writeFile(join(out,name+'.png'),Buffer.from(r.data,'base64'))}
  const viewport=async(width,height=1000)=>{await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<1024});await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')}
  const type=async(selector,value)=>inPage((s,v)=>{const n=document.querySelector(s),proto=n.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:n.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(n,v);n.dispatchEvent(new Event(n.tagName==='SELECT'?'change':'input',{bubbles:true}))},selector,value)
  const textClick=async(text)=>{const selector=await inPage(t=>{const n=[...document.querySelectorAll('button,a,summary')].find(n=>n.textContent.trim()===t);if(!n)throw Error('Missing control '+t);n.setAttribute('data-test-click','yes');return '[data-test-click="yes"]'},text);await click(selector);await evaluate('document.querySelector("[data-test-click]")?.removeAttribute("data-test-click")')}
  const filter=async(caption,choice)=>{await textClick(caption);await wait("document.querySelector('.admin-filters dialog:modal')");await inPage(t=>{const node=[...document.querySelectorAll('.admin-filters dialog button')].find(n=>n.textContent.trim()===t);if(!node)throw Error('Missing filter option '+t);node.click()},choice);await wait("!document.querySelector('.admin-filters dialog')")}
  const go=async(path,ready)=>{await command('Page.navigate',{url:base+path});await wait(ready);await inPage(()=>{window.__confirmMessages=[];window.__confirmResult=true;window.confirm=message=>{window.__confirmMessages.push(message);return window.__confirmResult}})}
  const overflow=async()=>assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
  const section=async index=>{await inPage(i=>document.querySelectorAll('.admin-sections button')[i].focus({preventScroll:true}),index);await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await evaluate('new Promise(r=>setTimeout(r,450))')}
  const frame=()=>evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
  const fullShot=async name=>{await evaluate('document.fonts.ready');await evaluate('new Promise(r=>setTimeout(r,300))');const m=await command('Page.getLayoutMetrics');const r=await command('Page.captureScreenshot',{format:'png',captureBeyondViewport:true,clip:{x:0,y:0,width:m.cssContentSize.width,height:m.cssContentSize.height,scale:1}});await writeFile(join(out,name+'.png'),Buffer.from(r.data,'base64'))}
  await viewport(1280,960)
  await go('/admin',"document.querySelector('#email')")
  await check('protected routes, failed login and non-admin rejection retain authentication boundaries',async()=>{
    assert.equal(await evaluate('location.pathname'),'/admin/login');assert.equal(await evaluate("!!document.querySelector('#password[type=password][autocomplete=current-password]')"),true)
    await type('#email','admin@example.invalid');await type('#password','invalid');await textClick('登入');await wait("document.querySelector('[role=alert]')?.textContent.includes('不正確')")
    await type('#email','member@example.invalid');await type('#password','synthetic-only');await textClick('登入');await wait("document.querySelector('[role=alert]')?.textContent.includes('沒有管理員')")
    assert.equal(await evaluate('location.pathname'),'/admin/login')
  })
  await check('successful synthetic Admin login reaches requested route and active management navigation',async()=>{
    await type('#email','admin@example.invalid');await type('#password','synthetic-only');await textClick('登入');await wait("document.querySelectorAll('.admin-list-row').length===12")
    assert.equal(await evaluate("document.querySelector('.admin-workspace-nav [aria-current]')?.textContent"),'提示詞管理');await overflow()
  })
  await wait("[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>n.naturalWidth>0&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).opacity==='1')");await textClick('最新優先');await wait("document.querySelector('.admin-filters dialog:modal')");await shot('01-prompt-management');await textClick('完成')
  await check('Prompt search, category, AND tags, visibility, sorting and pagination retain query contracts',async()=>{
    await textClick('下一頁');await wait("location.search.includes('page=2')&&document.querySelectorAll('.admin-list-row').length===1")
    await textClick('上一頁');await wait("document.querySelectorAll('.admin-list-row').length===12")
    await type('[aria-label="搜尋管理提示詞"]','午後');await wait("document.querySelectorAll('.admin-list-row').length===1")
    assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list').at(-1).args.search"),'午後')
    await type('[aria-label="搜尋管理提示詞"]','');await wait("document.querySelectorAll('.admin-list-row').length===12")
    await filter('全部狀態','私密');await wait("document.querySelectorAll('.admin-list-row').length===4")
    await filter('最新優先','標題排序');await wait("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list').at(-1).args.sort==='title'")
    await click('.admin-filters button[aria-haspopup="dialog"]');await wait("document.querySelector('dialog[open]')");await textClick('人像攝影');await wait("location.search.includes('category=c0')")
    await textClick('全部標籤')
    await wait("document.querySelector('dialog[open]')");await textClick('柔和光線');await textClick('底片質感');await textClick('完成');await wait("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list').at(-1).args.tagIds.length===2")
    await textClick('清除篩選');await wait("!location.search.includes('category')&&!location.search.includes('tag=')")
  })
  await go('/admin/prompts/p0/edit?return=q%3D%25E7%25AA%2597%25E9%2582%258A',"document.querySelector('#title')")
  await check('Prompt editor preserves all values, exact section order and selected-only default Tags',async()=>{
    assert.equal(await evaluate("document.querySelector('#title').value"),'午後窗邊的溫柔光影')
    assert.deepEqual(await inPage(()=>[...document.querySelectorAll('.admin-panel')].map(n=>n.id)),['prompt-basic','prompt-tags','prompt-images','prompt-visibility'])
    assert.equal(await evaluate("document.querySelectorAll('[aria-label=\"已選取的標籤\"] button').length"),2)
    assert.equal(await evaluate("!!document.querySelector('[aria-label=\"現有標籤\"]')"),false)
    assert.equal(await evaluate("document.querySelector('a[href^=\"/admin?\"]').getAttribute('href')"),'/admin?q=%E7%AA%97%E9%82%8A')
  })

  await check('Tags search, no-results, removal, bulk confirmation and save-time-only creation',async()=>{
    const before=await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='save_gallery_prompt'||c.kind==='mutate_gallery_taxonomy').length")
    await type('#tag-search','不存在');assert.equal(await evaluate("document.querySelector('[aria-label=\"現有標籤\"]').textContent.includes('找不到')"),true)
    await type('#tag-search','自然色彩');await textClick('自然色彩');await type('#tag-search','');await click('[aria-label="移除 自然色彩"]')
    await textClick('批量貼上標籤');await type('#tag-bulk','柔和光線, 新測試標籤');await textClick('辨識並加入');await wait("document.querySelector('.admin-save-bar button').disabled")
    await textClick('確認加入');await wait("!document.querySelector('.admin-save-bar button').disabled");assert.equal(await evaluate("document.querySelector('[aria-label=\"移除待建立標籤 新測試標籤\"]')!==null"),true)
    assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='save_gallery_prompt'||c.kind==='mutate_gallery_taxonomy').length"),before)
    await click('[aria-label="移除待建立標籤 新測試標籤"]');await textClick('批量貼上標籤')
  })
  await check('Prompt image viewer is modal with Escape, restored focus, stable thumbnails and reversible pending removal',async()=>{
    await inPage(()=>{window.__thumb=document.querySelector('.admin-image-media img');window.__thumbLoads=0;window.__thumb.addEventListener('load',()=>window.__thumbLoads++)})
    await click('.admin-image-open');await wait("document.querySelector('.admin-image-viewer:modal')")
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"),'關閉圖片預覽')
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait("!document.querySelector('.admin-image-viewer')")
    assert.equal(await evaluate("document.activeElement===document.querySelector('.admin-image-open')"),true)
    assert.equal(await evaluate("window.__thumb===document.querySelector('.admin-image-media img')&&window.__thumbLoads===0"),true)
    await click('[aria-label="標記刪除圖片"]');await wait("document.querySelector('[data-removing]')");await click('[aria-label="取消刪除圖片"]');assert.equal(await evaluate("!!document.querySelector('[data-removing]')"),false)
  })
  const files=async(selector,count=1,invalid=false)=>inPage(async(s,count,invalid)=>{const canvas=document.createElement('canvas');canvas.width=80;canvas.height=120;canvas.getContext('2d').fillRect(0,0,80,120);const blob=await new Promise(r=>canvas.toBlob(r,'image/png'));const dt=new DataTransfer();for(let i=0;i<count;i++)dt.items.add(new File([invalid?'bad':blob],'synthetic-'+i+(invalid?'.txt':'.png'),{type:invalid?'text/plain':'image/png'}));const input=document.querySelector(s);input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))},selector,count,invalid)
  await check('Prompt multi-file validation, five-image limit, pending previews, removal and paste upload',async()=>{
    await files('input[type=file]',1,true);await wait("document.querySelector('[role=alert]')?.textContent.includes('格式')");await files('input[type=file]',3);await wait("document.querySelector('[role=alert]')?.textContent.includes('最多')")
    await files('input[type=file]',2);await wait("document.querySelectorAll('.admin-image-card').length===5");assert.equal(await evaluate("!!document.querySelector('input[type=file]')"),false)
    await click('[aria-label="移除圖片"]');await click('[aria-label="移除圖片"]')
    await inPage(async()=>{const c=document.createElement('canvas');c.width=30;c.height=40;const blob=await new Promise(r=>c.toBlob(r));const dt=new DataTransfer();dt.items.add(new File([blob],'paste.png',{type:'image/png'}));document.querySelector('form').dispatchEvent(new ClipboardEvent('paste',{clipboardData:dt,bubbles:true,cancelable:true}))});await wait("document.querySelectorAll('.admin-image-card').length===4")
    await click('[aria-label="移除圖片"]')
  })
  await check('Prompt unsaved-link guard, section navigation and private-save confirmation/error never lose edits',async()=>{
    await type('#description','保留尚未儲存的內容');await inPage(()=>window.__confirmResult=false);await click('a[href="/admin/modules"]');assert.equal(await evaluate('location.pathname'),'/admin/prompts/p0/edit')
    await section(2);assert.equal(await evaluate('document.activeElement.id'),'prompt-images');assert.equal(await evaluate("document.querySelector('.admin-sections [aria-current]').textContent"),'預覽圖片');await inPage(()=>window.__confirmResult=true)
    await click('#prompt-visibility button:nth-child(2)');await inPage(()=>window.__adminFixture.denyNext=true);await click('.admin-save-bar button');await wait("document.querySelector('[role=alert]')?.textContent.includes('42501')")
    assert.equal(await evaluate("document.querySelector('#description').value"),'保留尚未儲存的內容');assert.equal(await evaluate("window.__confirmMessages.some(m=>m.includes('設為私密'))"),true)
  })
  await check('Prompt save retains revision, selected relationships, visibility and return query',async()=>{
    await click('.admin-save-bar button');await wait("location.pathname==='/admin'");assert.equal(await evaluate("location.search"),'?q=%E7%AA%97%E9%82%8A')
    const args=await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='save_gallery_prompt').at(-1).args");assert.equal(args.p_expected,1);assert.equal(args.p_data.is_published,false);assert.equal(args.p_images.length,3);assert.deepEqual(args.p_tag_ids,await evaluate('window.__adminFixture.tags.slice(0,2).map(t=>t.id)'))
  })
  await go('/admin/modules/m0/edit',"document.querySelector('#module-name')")
  await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="pastel-blush"]');await section(2);await shot('04-module-editor-images-visibility')
  await check('Module editor retains type enum, alt text, existing ordering, image removal and signed refresh',async()=>{
    assert.equal(await evaluate("document.querySelector('#module-type').value"),'Character');assert.equal(await evaluate("document.querySelector('#module-type option:checked').textContent"),'角色')
    await inPage(()=>document.querySelector('.admin-image-media img').dispatchEvent(new Event('error')));await wait("window.__adminFixture.calls.some(c=>c.kind==='module-api'&&c.query.includes('images_only=true'))");
    await type('[aria-label="圖片 1 替代文字"]','新的替代文字');await textClick('前移').catch(()=>{});await click('.admin-image-card:nth-child(2) button.btn-secondary');await frame()
    assert.equal(await evaluate("document.querySelector('[aria-label=\"圖片 2 替代文字\"]').value"),'新的替代文字')
    await click('.admin-image-open');await wait("document.querySelector('.admin-image-viewer:modal')");await click('[aria-label="關閉圖片預覽"]');await textClick('移除');await wait("document.querySelectorAll('.admin-image-card').length===1")
  })
  await check('Module new upload uses existing encoder/storage flow; save preserves English type and metadata',async()=>{
    await files('input[type=file]',1,true);await wait("document.querySelector('[role=alert]')?.textContent.includes('JPEG')");await files('input[type=file]',4);await wait("document.querySelector('input[type=file]').disabled");for(let i=0;i<4;i++)await click('button[aria-label^="移除待上傳圖片"]');await wait("!document.querySelector('input[type=file]').disabled");await type('#module-type','Lighting');await click('#module-visibility button:nth-child(2)');await files('input[type=file]',1);await wait("document.querySelectorAll('.admin-image-open').length===2")
    await click('.admin-save-bar button');await wait("location.pathname==='/admin/modules'")
    const call=await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='module-api'&&c.method==='PATCH').at(-1)");assert.equal(call.body.module_type,'Lighting');assert.equal(call.body.is_published,false);assert.equal(call.body.images.length,2);assert.equal(call.body.updated_at,'2026-11-01T00:00:00Z');assert.equal(await evaluate('window.__adminFixture.uploads.length'),2);assert.equal(await evaluate("window.__adminFixture.uploads[1].type"),'image/webp')
  })
  await check('Module management query filters, pagination, return links and deletion confirmation remain usable',async()=>{
    await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await wait("[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>n.naturalWidth>0&&n.getBoundingClientRect().width>0&&n.getBoundingClientRect().height>0&&getComputedStyle(n).opacity==='1')");await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="pastel-lavender"]');await shot('02-module-management');await filter('全部類型','場景');await wait("document.querySelectorAll('.admin-list-row').length===4");assert.equal(await evaluate("location.search.includes('type=Scene')"),true)
    await textClick('清除篩選');await wait("document.querySelectorAll('.admin-list-row').length===12");await textClick('下一頁');await wait("document.querySelectorAll('.admin-list-row').length===1")
    await inPage(()=>window.__confirmResult=false);await click('.admin-delete');assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.method==='DELETE').length"),0)
    await inPage(()=>{window.__confirmResult=true;window.__adminFixture.saveDelay=150});await click('.admin-delete');await wait("document.querySelector('.admin-delete:disabled')");await wait("window.__adminFixture.calls.some(c=>c.method==='DELETE')");await wait("!document.querySelector('.admin-delete:disabled')")
  })
  await go('/admin/taxonomy',"document.querySelectorAll('.admin-taxonomy-panel').length===2&&document.querySelectorAll('.admin-taxonomy-items button').length>10")
  await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="pastel-blush"]');await frame()
  await check('Taxonomy add, empty input, confirmation, relationship restriction and error feedback',async()=>{
    await type('[aria-label="分類管理名稱"]','新的分類');await click('[aria-label="新增分類管理"]');await wait("document.querySelector('.admin-taxonomy-items').textContent.includes('新的分類')")
    await inPage(()=>window.__confirmResult=false);await click('[aria-label="刪除 新的分類"]');assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='mutate_gallery_taxonomy').length"),1)
    await inPage(()=>window.__confirmResult=true);await click('[aria-label="刪除 人像攝影"]');await wait("document.querySelector('[role=alert]')?.textContent.includes('未確認')");assert.equal(await evaluate("!!document.querySelector('[aria-label=\"刪除 人像攝影\"]')"),true)
    await click('[aria-label="刪除 新的分類"]');await wait("!document.querySelector('[aria-label=\"刪除 新的分類\"]')")
  })
  for(const width of [320,390,820,1280,1728])await check(width+'px Admin lists, form sections, image controls and sticky Save have no overflow or hidden focus',async()=>{
    await viewport(width,900);await go('/admin',"document.querySelectorAll('.admin-list-row').length===12");await overflow()
    await inPage(()=>{document.querySelector('.admin-row-title').textContent='非常長的提示詞標題'.repeat(15)});await overflow()
    for(const n of await inPage(()=>[...document.querySelectorAll('.admin-row-actions :is(a,button)')].map(n=>({w:n.getBoundingClientRect().width,h:n.getBoundingClientRect().height}))))assert(n.w>=44&&n.h>=44)
    if(width===390){await inPage(()=>document.querySelector('.admin-row-title').textContent=window.__adminFixture.prompts[0].title);await frame()}
    await go('/admin/prompts/p0/edit',"document.querySelector('#title')");await overflow();await section(1);await evaluate('new Promise(r=>setTimeout(r,400))')
    const rect=await inPage(()=>({top:document.querySelector('#prompt-tags').getBoundingClientRect().top,bottom:document.querySelector('.admin-sections').getBoundingClientRect().bottom,header:document.querySelector('header').getBoundingClientRect().bottom}));assert(rect.top>=rect.header-1);if(width<1024)assert(rect.top>=rect.bottom-1&&rect.top<=rect.bottom+30,JSON.stringify({width,...rect}))
    await click('#category');await overflow();if(width===390){await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="pastel-mint"]');await section(1);await evaluate('new Promise(r=>setTimeout(r,400))');await shot('03-mobile-editor-navigation')}
    await section(3);await evaluate('new Promise(r=>setTimeout(r,400))');await inPage(()=>document.querySelector('#prompt-visibility button').focus());const b=await inPage(()=>({field:document.activeElement.getBoundingClientRect().toJSON(),save:document.querySelector('.admin-save-bar').getBoundingClientRect().toJSON()}));assert(b.field.bottom<=b.save.top||width>=640)
    await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await overflow();await go('/admin/modules/m0/edit',"document.querySelector('#module-name')");await section(2);await frame();await overflow();await go('/admin/taxonomy',"document.querySelectorAll('.admin-taxonomy-panel').length===2");await overflow()
  })
  await check('four real theme controls update Admin surfaces, selected tags and login at narrow width',async()=>{
    await viewport(1280,960);await go('/admin/prompts/p0/edit',"document.querySelector('#title')")
    for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){await click('[aria-label="網站配色"]');await wait("document.querySelector('.archive-theme-dialog:modal')");await click('[data-palette="'+theme+'"]');await wait("!document.querySelector('.archive-theme-dialog')");assert.equal(await evaluate('document.documentElement.dataset.theme'),theme);await overflow()}
    await viewport(320,900);await click('.mobile-more-trigger');await wait("document.querySelector('.mobile-more-dialog:modal')");await click('.mobile-more-dialog button[title="登出"]');await wait("document.querySelector('#password')");await overflow();assert.equal(await evaluate('location.pathname'),'/admin/login')
  })
  await check('create forms preserve native required validation and new records save only explicitly',async()=>{
    await type('#email','admin@example.invalid');await type('#password','synthetic-only');await textClick('登入');await wait("document.querySelector('.admin-workspace-nav')")
    await go('/admin/prompts/new',"document.querySelector('#title')");await click('.admin-save-bar button');assert.equal(await evaluate("window.__adminFixture.calls.some(c=>c.kind==='save_gallery_prompt')"),false)
    await type('#title','新提示詞');await type('#content','新內容');await files('input[type=file]',1);await click('.admin-save-bar button');await wait("location.pathname==='/admin'");assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='save_gallery_prompt').at(-1).args.p_expected"),0);assert.equal(await evaluate('window.__adminFixture.uploads.length'),2)
    await go('/admin/modules/new',"document.querySelector('#module-name')");await click('.admin-save-bar button');assert.equal(await evaluate("window.__adminFixture.calls.some(c=>c.kind==='module-api'&&c.method==='POST')"),false)
    await type('#module-name','新模組');await type('#module-content','保留原文\n第二行');await click('.admin-save-bar button');await wait("location.pathname==='/admin/modules'");assert.equal(await evaluate("window.__adminFixture.calls.find(c=>c.kind==='module-api'&&c.method==='POST').body.module_type"),'Other')
  })
  await check('Prompt delete confirms explicitly and never runs when canceled; reduced-motion viewer is quiet',async()=>{
    await go('/admin',"document.querySelectorAll('.admin-list-row').length===12");await inPage(()=>window.__confirmResult=false);await click('.admin-row-actions button');assert.equal(await evaluate("window.__adminFixture.calls.some(c=>c.kind==='delete_gallery_prompt')"),false);await inPage(()=>window.__confirmResult=true);await click('.admin-row-actions button');await wait("window.__adminFixture.calls.some(c=>c.kind==='delete_gallery_prompt')")
    await go('/admin/prompts/p0/edit',"document.querySelector('#title')");await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await click('.admin-image-open');await wait("document.querySelector('.admin-image-viewer:modal')");assert.equal(await evaluate("getComputedStyle(document.querySelector('.admin-image-viewer')).animationName"),'none');await click('[aria-label="關閉圖片預覽"]');assert.deepEqual(errors,[])
  })

  await check('Prompt thumbnails use the authorized thumbnail route, fail visibly and recover once without repeated requests',async()=>{
    await go('/admin',"document.querySelectorAll('.admin-list-row').length===12");await wait("window.__adminFixture.calls.some(c=>c.kind==='private-image')");
    assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='private-image').every(c=>c.authorized&&c.query.includes('variant=thumbnail'))"),true)
    // Unmount private rows first: narrowing an existing list correctly retains decoded images.
    await filter('全部狀態','公開');await wait("document.querySelectorAll('.admin-list-row').length===9")
    await inPage(()=>window.__adminFixture.failImageReads=true);await filter('公開','私密');await wait("document.querySelectorAll('.admin-list-thumbnail .detail-image-retry').length===4")
    const before=await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='private-image').length");await evaluate('new Promise(r=>setTimeout(r,350))');assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='private-image').length"),before)
    await inPage(()=>window.__adminFixture.failImageReads=false);await click('.admin-list-thumbnail .detail-image-retry');await wait("document.querySelector('.admin-list-thumbnail img')?.naturalWidth>0&&document.querySelector('.admin-list-thumbnail img').classList.contains('is-loaded')")
    assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='private-image').length"),before+1)
  })
  await check('Module thumbnails have real painted geometry; original :empty selector reproduced the disappearing image',async()=>{
    await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await wait("document.querySelector('.admin-list-thumbnail .is-loaded')")
    const old=await inPage(()=>{const host=document.createElement('div'),img=document.createElement('img'),style=document.createElement('style');style.textContent='.r1-original .admin-list-thumbnail:empty{display:none}';host.className='r1-original';img.className='admin-list-thumbnail';host.append(img,style);document.querySelector('[data-admin]').append(host);const result={empty:img.matches(':empty'),display:getComputedStyle(img).display};host.remove();return result});assert.deepEqual(old,{empty:true,display:'none'})
    assert.equal(await inPage(()=>[...document.querySelectorAll('.admin-list-thumbnail img')].slice(0,3).every(n=>n.naturalWidth&&n.getBoundingClientRect().width>=40&&n.getBoundingClientRect().height>=40&&getComputedStyle(n).opacity==='1')),true)
    await inPage(()=>document.querySelector('.admin-list-thumbnail img').dispatchEvent(new Event('error')));await wait("window.__adminFixture.calls.filter(c=>c.kind==='module-api'&&c.method==='GET').length>=2");await click('.admin-list-thumbnail [aria-label="重試圖片"]');await wait("document.querySelector('.admin-list-thumbnail .is-loaded')");await overflow()
  })
  for(const [path,label] of [['/admin','搜尋管理提示詞'],['/admin/modules','搜尋模組']])await check(path+' Chinese IME and mixed input commit once after composition, preserve focus and debounce',async()=>{
    await go(path,"document.querySelectorAll('.admin-list-row').length===12")
    for(const prefix of ['', 'English ']){
      await type('[aria-label="'+label+'"]',prefix);await evaluate('new Promise(r=>setTimeout(r,400))');
      const before=await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list'||(c.kind==='module-api'&&c.method==='GET')).length")
      await inPage((label,prefix)=>{const n=document.querySelector('input[aria-label="'+label+'"]');window.__imeNode=n;n.focus();n.dispatchEvent(new CompositionEvent('compositionstart',{data:'',bubbles:true}));Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,prefix+'a');n.dispatchEvent(new InputEvent('input',{data:'a',isComposing:true,bubbles:true}))},label,prefix)
      await evaluate('new Promise(r=>setTimeout(r,400))');assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list'||(c.kind==='module-api'&&c.method==='GET')).length"),before)
      assert.equal(await evaluate("new URLSearchParams(location.search).get('q')||''"),prefix)
      await inPage(prefix=>{const n=window.__imeNode;Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(n,prefix+'啊');n.dispatchEvent(new CompositionEvent('compositionend',{data:'啊',bubbles:true}));n.dispatchEvent(new InputEvent('input',{data:'啊',isComposing:false,bubbles:true}))},prefix)
      assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list'||(c.kind==='module-api'&&c.method==='GET')).length"),before)
      await wait("new URLSearchParams(location.search).get('q')==="+JSON.stringify(prefix+'啊'));await evaluate('new Promise(r=>setTimeout(r,400))')
      assert.equal(await evaluate("window.__imeNode.value"),prefix+'啊');assert.equal(await evaluate('document.activeElement===window.__imeNode'),true)
      assert.equal(await evaluate("window.__adminFixture.calls.filter(c=>c.kind==='prompt-list'||(c.kind==='module-api'&&c.method==='GET')).length"),before+1)
    }
  })
  await check('section selection stays coherent down/up during smooth scroll, follows manual scroll, and preserves unsaved values',async()=>{
    for(const width of [320,390,820,1280]){
      await viewport(width,900);await go('/admin/prompts/p0/edit',"document.querySelector('#title')");await type('#description','尚未儲存的編輯');
      for(const index of [3,0,2,1,0]){
        await inPage(i=>document.querySelectorAll('.admin-sections button')[i].click(),index)
        for(let i=0;i<5;i++){assert.equal(await inPage(()=>document.querySelector('.admin-sections [aria-current]')?.textContent),['基本資訊','分類與標籤','預覽圖片','可見範圍'][index]);await evaluate('new Promise(r=>setTimeout(r,40))')}
        await evaluate('new Promise(r=>setTimeout(r,250))');assert.equal(await evaluate("document.querySelectorAll('.admin-sections [aria-current]').length"),1)
      }
      await inPage(()=>{window.dispatchEvent(new WheelEvent('wheel'));const node=document.querySelector('#prompt-images'),nav=document.querySelector('.admin-sections');window.scrollTo({top:scrollY+node.getBoundingClientRect().top-parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--site-header-height'))-(innerWidth<1024?nav.offsetHeight:0)-14,behavior:'instant'})});await evaluate('new Promise(r=>setTimeout(r,100))');assert.equal(await evaluate("document.querySelector('.admin-sections [aria-current]')?.textContent"),'預覽圖片');assert.equal(await evaluate("document.querySelector('#description').value"),'尚未儲存的編輯')
      if(width<1024)assert.equal(await evaluate("getComputedStyle(document.querySelector('.admin-sections')).flexWrap"),'nowrap')
    }
  })
  await check('Admin dropdown keyboard focus and outside dismissal reuse the native Gallery modal at mobile width',async()=>{
    await viewport(320,900);await go('/admin/modules',"document.querySelectorAll('.admin-list-row').length===12");await inPage(()=>document.querySelector('.admin-filters button[aria-haspopup]').focus());await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await wait("document.querySelector('.admin-filters dialog:modal')");assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"),'搜尋類型')
    await command('Input.dispatchMouseEvent',{type:'mousePressed',x:1,y:1,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:1,y:1,button:'left',clickCount:1});await wait("!document.querySelector('.admin-filters dialog')");assert.equal(await evaluate("document.activeElement.getAttribute('aria-haspopup')"),'dialog');await overflow()
  })

  await check('shared shell keeps public Gallery, Library, Detail and Builder presentation separate from Admin',async()=>{
    for(const [path,ready] of [['/',"document.querySelector('.gallery-prototype')"],['/modules',"document.querySelector('[data-library]')"],['/prompts/p0',"document.querySelector('.detail-shell')"],['/modules/builder',"document.querySelector('.builder-page')"]]){
      await go(path,ready);assert.equal(await evaluate("!!document.querySelector('[data-admin],.admin-workspace-nav')"),false);await overflow()
    }
    assert.deepEqual(errors,[])
  })
  await writeFile(join(out,'browser-results.json'),JSON.stringify({pass:count,fail:0,results,errors},null,2))
} finally {clearTimeout(timer);socket?.close();browser.kill()}
