// Dependency-free browser regression tests against an explicitly started mock Vite server.
// Run: node tests/modules.browser.mjs [http://127.0.0.1:5173]
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
const base = process.argv[2] || 'http://127.0.0.1:5173'
const profile = await mkdtemp(join(tmpdir(), 'module-002-browser-'))
const screenshotDir = process.env.MODULE_SCREENSHOT_DIR || profile
const browser = spawn(process.env.MODULE_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', [
  '--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', `--user-data-dir=${profile}`, 'about:blank',
], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
let socket, count = 0, nextId = 0
const delayedImages = [], failedImages = []
let recoverOriginal = false
const recoveredSvg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750"><rect width="600" height="750" fill="#78958a"/></svg>').toString("base64")
const pending = new Map(), errors = []
const timeout = setTimeout(() => { browser.kill(); throw new Error('Browser tests timed out') }, 90000)
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = ''
    browser.stderr.on('data', data => { output += data; const match = output.match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]) })
    browser.on('error', reject); browser.on('exit', code => reject(new Error('Browser exited: ' + code)))
  })
  socket = new WebSocket(endpoint)
  await once(socket, 'open')
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data)
    if (message.id) { const waiter = pending.get(message.id); pending.delete(message.id); if (message.error) waiter?.reject(new Error(message.error.message)); else waiter?.resolve(message.result) }
    if (message.method === 'Page.javascriptDialogOpening') void send('Page.handleJavaScriptDialog', { accept: true }, message.sessionId)
    if (message.method === 'Runtime.exceptionThrown') errors.push(message.params.exceptionDetails.text)
    if (message.method === 'Fetch.requestPaused') {
      if ((message.params.request.url.includes('/r1-original.svg') || message.params.request.url.includes('/r2-original.svg'))) { delayedImages.push(message); return }
      if (message.params.request.url.includes('/r1-failed.svg')) { failedImages.push(message); void send('Fetch.fulfillRequest',{requestId:message.params.requestId,responseCode:recoverOriginal?200:503,responseHeaders:[{name:'Content-Type',value:'image/svg+xml'}],body:recoverOriginal?recoveredSvg:''},message.sessionId).catch(()=>{}); return }
      const local=message.params.request.url.startsWith(base+'/')
      void send(local?'Fetch.continueRequest':'Fetch.failRequest',{requestId:message.params.requestId,...(local?{}:{errorReason:'BlockedByClient'})},message.sessionId).catch(error=>{if(!error.message.includes('Invalid InterceptionId'))errors.push(error.message)})
    }
  })
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const command = (method, params = {}) => send(method, params, sessionId)
  await command('Fetch.enable',{patterns:[{urlPattern:'http*',requestStage:'Request'}]}); await command('Runtime.enable'); await command('Page.enable'); await command('Page.bringToFront')
  const evaluate = async expression => {
    const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true })
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
    return result.result.value
  }
  const wait = async expression => {
    for (let i = 0; i < 200; i++) { if (await evaluate(`Boolean(${expression})`)) return; await new Promise(resolve => setTimeout(resolve, 40)) }
    throw new Error('Wait failed: ' + expression)
  }
  const click = text => evaluate(`(() => { const element = [...document.querySelectorAll('button,a')].find(e => e.textContent.trim() === ${JSON.stringify(text)} || e.getAttribute('aria-label') === ${JSON.stringify(text)}); if (!element) throw Error('Missing control: '+${JSON.stringify(text)}); element.click(); })()`)
  const input = (selector, value) => evaluate(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, ${JSON.stringify(value)}); e.dispatchEvent(new Event('input', {bubbles:true})); })()`)
  const check = async (name, task) => { await task(); count++; console.log('PASS ' + name) }
  await command('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 1, mobile: false })
  await command('Page.navigate', { url: base + '/modules' })
  await wait("document.querySelectorAll('article').length === 12")
  await check('desktop Library shares Archive navigation and retains the mock banner', async () => {
    assert.equal(await evaluate("document.querySelector('.archive-sidebar nav').textContent.includes('圖庫') && document.querySelector('.archive-sidebar nav').textContent.includes('模組庫')"), true)
    assert.equal(await evaluate("document.body.textContent.includes('MODULE MOCK DATA')"), true)
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true)
  })
  const desktopShot = await command('Page.captureScreenshot', { format: 'png' }); await writeFile(join(screenshotDir, 'library-desktop.png'), Buffer.from(desktopShot.data, 'base64'))
  await check('pagination requests the next page', async () => { await click('下一頁'); await wait("location.search.includes('page=2') && document.querySelector('article h2')?.textContent === '回望的瞬間 · 2' && document.querySelectorAll('article').length === 12"); assert.ok(await evaluate("document.body.textContent.includes('第 2 / 3 頁')")) })
  await check('search and empty state reset pagination', async () => {
    await input('input[type=search]', 'NO SUCH MODULE'); await wait("document.body.textContent.includes('還沒有符合的模組')")
    assert.equal(await evaluate("location.search.includes('page=')"), false)
    await click('瀏覽全部模組'); await wait("document.querySelectorAll('article').length === 12")
  })
  await check('type filter and independent tag AND selection', async () => {
    await click('全部類型')
    assert.deepEqual(await evaluate("[...document.querySelectorAll('dialog button[aria-pressed]')].map(b=>b.textContent.trim())"), ['角色','服裝','姿勢','場景','風格','構圖','光線','其他'])
    await click('角色'); await wait("document.querySelectorAll('article').length === 6")
    assert.equal(await evaluate("[...document.querySelectorAll('article')].every(e => e.textContent.includes('角色'))"), true)
    assert.equal(await evaluate("new URLSearchParams(location.search).get('type')"), 'Character')
    assert.equal(await evaluate("[...document.querySelectorAll('article')].some(e=>e.textContent.includes('Character'))"), false)
    await click('全部標籤'); await click('東方幻想'); await click('電影感'); await click('完成')
    await wait("document.body.textContent.includes('還沒有符合的模組')")
    assert.equal(await evaluate("new URLSearchParams(location.search).getAll('tag').length"), 2)
    await click('瀏覽全部模組'); await wait("document.querySelectorAll('article').length === 12")
  })
  await check('preview opens modal, exposes full content and five references, and returns focus', async () => {
    await evaluate("document.querySelector('button[aria-label^=預覽]').focus(); document.querySelector('button[aria-label^=預覽]').click()")
    await wait("document.querySelector('dialog pre')")
    assert.equal(await evaluate("document.querySelector('dialog').matches(':modal')"), true)
    assert.equal(await evaluate("document.querySelector('dialog .module-preview-chips .module-chip-type').textContent"), '角色')
    assert.equal(await evaluate("document.querySelectorAll('dialog img').length"), 7)
    assert.ok((await evaluate("document.querySelector('dialog pre').textContent")).startsWith('  山林旅人\n\n'))
    await evaluate("[...document.querySelectorAll('dialog button')].find(e=>e.textContent==='加入 Builder').click()")
    await evaluate(`(async () => {
      const {publicModules} = await import(performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === '/src/lib/publicModules.ts').name); window.__api = publicModules;
      window.__originalImages = publicModules.images; window.__imageRequests=0;
      publicModules.images = async (...args) => { window.__imageRequests++; return window.__originalImages(...args) };
      Object.defineProperty(document, 'visibilityState', {configurable:true,value:'visible'});
      document.querySelectorAll('dialog img').forEach(img=>img.dispatchEvent(new Event('error')));
    })()`)
    await wait('window.__imageRequests === 1')
    await evaluate("document.querySelectorAll('dialog img').forEach(img=>img.dispatchEvent(new Event('error')))")
    assert.equal(await evaluate('window.__imageRequests'), 1)
    await click('關閉'); await wait("!document.querySelector('dialog')")
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')?.startsWith('預覽')"), true)
    assert.equal(await evaluate("document.querySelectorAll('button button').length"), 0)
  })
  await check('Module Preview copies only exact original content and announces success/failure', async () => {
    const original = '  原始內容\t\r\n\r\n保留空白與換行。  \n'
    await evaluate(`window.__copyDetail=window.__api.detail; window.__api.detail=async(...args)=>{const result=await window.__copyDetail(...args);return {...result,data:{...result.data,content:${JSON.stringify(original)}}}}; Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copied=text}})`)
    await evaluate("document.querySelector('button[aria-label^=預覽]').click()")
    await wait("!!document.querySelector('dialog pre')")
    await click('複製模組原文')
    await wait("document.querySelector('dialog [role=status][aria-live=polite]').textContent==='已複製模組原文'")
    assert.equal(await evaluate('window.__copied'), original)
    await evaluate("Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async()=>{throw Error('denied')}})")
    await click('複製模組原文')
    await wait("document.querySelector('dialog [role=status][aria-live=polite]').textContent.includes('複製失敗')")
    await evaluate('window.__api.detail=window.__copyDetail')
    await click('關閉'); await wait("!document.querySelector('dialog')")
  })
  await check('library selection toggles individual modules without changing the preview content', async () => {
    await evaluate("document.querySelector('article button[aria-pressed]').click()")
    await wait("document.querySelector('.module-selection-summary summary').textContent.includes('0')")
    await evaluate("document.querySelector('article button[aria-pressed]').click()")
    await wait("document.querySelector('.module-selection-summary summary').textContent.includes('1')")
  })
  await check('same-type multi-selection and Builder route', async () => {
    await evaluate("document.querySelectorAll('article')[1].querySelector('button[aria-pressed]').click()")
    await wait("document.querySelector('.module-selection-summary summary').textContent.includes('2')")
    await click('開啟 Builder'); await wait("document.querySelectorAll('textarea').length===2")
    assert.ok(await evaluate("document.body.textContent.includes('已選取多個 角色')"))
    assert.equal(await evaluate("document.querySelector('.builder-card-meta .module-chip').textContent"), '角色')
    await evaluate("document.querySelectorAll('.builder-disclosure').forEach(b=>b.click())")
  })
  await check('individual Builder copy preserves original and deliberately empty edited content', async () => {
    await evaluate("Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copied=text}})")
    await click('複製內容')
    await wait("document.querySelector('[role=status][aria-live=polite]').textContent.includes('已複製模組內容')")
    assert.equal(await evaluate('window.__copied'), await evaluate("document.querySelector('textarea').value"))
    await input('textarea', '')
    await click('複製內容')
    await wait("window.__copied===''")
    await click('還原原文')
    await wait("document.querySelector('textarea').value.length>0")
  })
  const edited = '  自訂中文\n\n保留空白與換行。  '
  await check('temporary edit, reorder and assembled text', async () => {
    await input('textarea', edited)
    await evaluate("document.querySelector('button[aria-label^=下移]').click()")
    await wait("document.querySelectorAll('textarea')[1].value.startsWith('  自訂中文')")
    const values = await evaluate("[...document.querySelectorAll('textarea')].map(e=>e.value)")
    assert.equal(await evaluate("document.querySelector('pre').textContent"), values.join('\n\n---\n\n'))
    assert.equal(values[1], edited)
  })
  await check('individual Builder copy uses temporary edits after reorder and announces failure', async () => {
    await evaluate("document.querySelectorAll('article')[1].querySelector('button[aria-label^=複製內容]').click()")
    await wait("document.querySelector('[role=status][aria-live=polite]').textContent.includes('已複製模組內容')")
    assert.equal(await evaluate('window.__copied'), edited)
    await evaluate("Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async()=>{throw Error('denied')}})")
    await click('複製內容')
    await wait("document.querySelector('[role=status][aria-live=polite]').textContent.includes('複製失敗')")
  })
  await check('visibility source/image refresh preserves temporary edits and respects hidden tabs', async () => {
    await evaluate('window.__builderDetail=window.__api.detail;window.__sourceRequests=0;window.__api.detail=async(...args)=>{window.__sourceRequests++;return window.__builderDetail(...args)}')
    await evaluate(`Object.defineProperty(document, 'visibilityState', { configurable:true, value:'hidden' }); document.dispatchEvent(new Event('visibilitychange')); window.__beforeSources=window.__sourceRequests`)
    assert.equal(await evaluate('window.__sourceRequests'), await evaluate('window.__beforeSources'))
    await evaluate(`Object.defineProperty(document, 'visibilityState', { configurable:true, value:'visible' }); document.dispatchEvent(new Event('visibilitychange'))`)
    await wait('window.__sourceRequests > window.__beforeSources')
    assert.equal(await evaluate("document.querySelectorAll('textarea')[1].value"), edited)
    await evaluate('window.__api.detail=window.__builderDetail;window.__api.images=window.__originalImages')
  })
  await check('copy success and failure feedback', async () => {
    await evaluate("Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true, value:async text=>{window.__copied=text}})")
    await click('複製完整提示詞'); await wait("document.body.textContent.includes('已複製完整提示詞')")
    assert.equal(await evaluate('window.__copied'), await evaluate("document.querySelector('pre').textContent"))
    await evaluate("Object.defineProperty(navigator.clipboard, 'writeText', {configurable:true, value:async()=>{throw Error('denied')}})")
    await click('複製完整提示詞'); await wait("document.body.textContent.includes('複製失敗')")
  })
  await check('individual Builder copy stays disabled during loading and failed loads, then recovers', async () => {
    await click('加入模組'); await wait("document.querySelectorAll('article').length===12")
    await evaluate("window.__loadingDetail=window.__api.detail; window.__api.detail=(...args)=>new Promise((resolve,reject)=>{window.__pendingCopyLoad={resolve:async()=>resolve(await window.__loadingDetail(...args)),reject}}); document.querySelectorAll('article')[2].querySelector('button[aria-pressed]').click()")
    await wait('!!window.__pendingCopyLoad')
    await click('開啟 Builder'); await wait("document.querySelectorAll('article').length===3")
    assert.equal(await evaluate("document.querySelectorAll('article')[2].querySelector('button[aria-label^=複製內容]')?.disabled ?? true"), true)
    await evaluate("window.__pendingCopyLoad.reject(Error('Copy test load failed'))")
    await wait("document.body.textContent.includes('Copy test load failed')")
    assert.equal(await evaluate("document.querySelectorAll('article')[2].querySelector('button[aria-label^=複製內容]')?.disabled ?? true"), true)
    await evaluate('window.__api.detail=window.__loadingDetail')
    await click('重新載入'); await wait("document.querySelectorAll('textarea').length===3")
    assert.equal(await evaluate("document.querySelectorAll('article')[2].querySelector('button[aria-label^=複製內容]').disabled"), false)
    await evaluate("document.querySelectorAll('article')[2].querySelector('button[aria-label^=移除]').click()")
    await wait("document.querySelectorAll('textarea').length===2")
  })
  await check('in-session return preserves edits, session storage contains IDs only', async () => {
    await click('加入模組'); await wait("document.querySelectorAll('article').length===12")
    await click('開啟 Builder'); await wait("document.querySelectorAll('textarea').length===2")
    assert.equal(await evaluate("document.querySelectorAll('textarea')[1].value"), edited)
    const stored = await evaluate("sessionStorage.getItem('module-builder-selection-v1')")
    assert.equal(JSON.parse(stored).length, 2)
    assert.equal(stored.includes('中文'), false)
  })
  await check('refresh restores IDs/order and discards temporary edits', async () => {
    await evaluate('window.__beforeReload=true'); await command('Page.reload', { ignoreCache: true }); await wait("!window.__beforeReload && document.querySelectorAll('textarea').length===2")
    assert.equal(await evaluate("document.querySelectorAll('textarea')[1].value.includes('自訂中文')"), false)
  })
  await check('unavailable selection recovery and individual removal', async () => {
    await evaluate("sessionStorage.setItem('module-builder-selection-v1', JSON.stringify(['00000000-0000-4000-8000-999999999999']))")
    await command('Page.reload'); await wait("document.body.textContent.includes('模組已刪除、取消發佈或無法存取，不會加入組合。')")
    assert.equal(await evaluate("[...document.querySelectorAll('button')].filter(e=>e.textContent==='複製完整提示詞').every(e=>e.disabled)"), true)
    assert.equal(await evaluate("[...document.querySelectorAll('button[aria-label^=複製內容]')].every(e=>e.disabled)"), true)
    await click('移除'); await wait("document.body.textContent.includes('從一片靈感開始')")
  })
  await check('mobile image-browsing Library and sticky Builder entry', async () => {
    await command('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
    await command('Page.navigate', { url: base + '/modules' }); await wait("document.querySelectorAll('article').length===12")
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true)
    const columns = await evaluate("getComputedStyle(document.querySelector('.module-grid')).gridTemplateColumns.split(' ').length")
    assert.equal(columns, 2)
    await evaluate("document.querySelector('button[aria-label^=預覽]').click()")
    await wait("document.querySelector('dialog pre')")
    assert.equal(await evaluate("Math.round(document.querySelector('dialog').getBoundingClientRect().width)"), 390)
    assert.equal(await evaluate("Math.round(document.querySelector('dialog').getBoundingClientRect().height)"), 844)
    await command('Input.dispatchKeyEvent', { type:'keyDown', key:'Escape', code:'Escape', windowsVirtualKeyCode:27 })
    await wait("!document.querySelector('dialog')")
    const libraryShot = await command('Page.captureScreenshot', { format:'png' }); await writeFile(join(screenshotDir, 'library-mobile.png'), Buffer.from(libraryShot.data, 'base64'))
    await evaluate("document.querySelector('article button[aria-pressed]').click()")
    await click('開啟 Builder'); await wait("document.querySelector('textarea')")
    assert.equal(await evaluate("getComputedStyle(document.querySelector('#builder-panel-preview')).display"), 'none')
    await evaluate("Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async text=>{window.__copied=text}})")
    await click('複製內容')
    await wait("document.querySelector('[role=status][aria-live=polite]').textContent.includes('已複製模組內容')")
    assert.equal(await evaluate('window.__copied'), await evaluate("document.querySelector('textarea').value"))
    await click('組合預覽'); assert.notEqual(await evaluate("getComputedStyle(document.querySelector('#builder-panel-preview')).display"), 'none')
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true)
    const shot = await command('Page.captureScreenshot', { format: 'png' }); await writeFile(join(screenshotDir, 'builder-mobile.png'), Buffer.from(shot.data, 'base64'))
  })
  await check('Gallery route remains reachable and separate from mock Modules', async () => {
    await click('圖庫'); await wait("location.pathname==='/'")
    assert.ok(await evaluate("document.querySelector('#gallery-title')?.textContent==='圖庫'"))
    assert.equal(await evaluate("document.body.textContent.includes('MODULE MOCK DATA')"), false)
  })
  await check('list and taxonomy failures stay visible and retry recovers without a silent fallback', async () => {
    await evaluate(`(async () => { const {publicModules} = await import(performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === '/src/lib/publicModules.ts').name); window.__api=publicModules; window.__list=publicModules.list; window.__taxonomy=publicModules.taxonomy; publicModules.list=async()=>{throw Error('Injected list offline')}; })()`)
    await click('模組庫'); await wait("document.body.textContent.includes('Injected list offline')")
    assert.equal(await evaluate("document.querySelectorAll('article').length"), 0)
    await evaluate('window.__api.list=window.__list')
    await click('重新載入'); await wait("document.querySelectorAll('article').length===12")
    await click('圖庫'); await wait("location.pathname==='/'")
    await evaluate("window.__api.taxonomy=async()=>{throw Error('Injected taxonomy offline')}")
    await click('模組庫'); await wait("document.querySelectorAll('article').length===12 && document.body.textContent.includes('Injected taxonomy offline')")
    await evaluate('window.__api.taxonomy=window.__taxonomy')
    await click('重新載入'); await wait("document.querySelectorAll('article').length===12 && !document.body.textContent.includes('Injected taxonomy offline')")
  })
  await check('detail failures expose retry and recover the original preview', async () => {
    await evaluate("window.__detail=window.__api.detail; window.__api.detail=async()=>{throw Error('Injected detail offline')}")
    await evaluate("document.querySelector('button[aria-label^=預覽]').click()")
    await wait("document.querySelector('dialog').textContent.includes('Injected detail offline')")
    await evaluate('window.__api.detail=window.__detail')
    await click('重新載入'); await wait("document.querySelector('dialog pre')")
    await click('關閉'); await wait("!document.querySelector('dialog')")
    await click('最新加入'); await click('最早加入')
    await wait("document.querySelector('article h2')?.textContent === '細節與質感 · 3'")
    assert.equal(await evaluate("new URLSearchParams(location.search).get('sort')"), 'oldest')
  })
  await check('current list failures clear totals/pagination and superseded requests cannot change loading or results', async () => {
    await evaluate(`(async () => {
      const {publicModules} = await import(performance.getEntriesByType('resource').find(e => new URL(e.name).pathname === '/src/lib/publicModules.ts').name);
      window.__stateApi=publicModules; window.__stateList=publicModules.list;
      window.__stateResult=await publicModules.list(new URLSearchParams('page_size=12'));
      window.__pendingLists={};
      publicModules.list=(params,signal)=>new Promise((resolve,reject)=>{window.__pendingLists[params.get('q')||'']={resolve,reject,signal}});
    })()`)
    const settle = () => evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    const assertCleared = async () => {
      assert.equal(await evaluate("document.querySelectorAll('article').length"), 0)
      assert.equal(await evaluate("document.body.textContent.includes('共 0 個模組')"), true)
      assert.equal(await evaluate("document.querySelector('nav[aria-label=提示詞分頁]') === null"), true)
    }
    const resolveCurrent = async key => {
      await evaluate(`window.__pendingLists[${JSON.stringify(key)}].resolve(window.__stateResult)`)
      await wait("document.querySelectorAll('article').length===12 && document.body.textContent.includes('共 27 個模組')")
    }
    await input('input[type=search]', 'state-current-failure')
    await wait("!!window.__pendingLists['state-current-failure']")
    await evaluate("window.__pendingLists['state-current-failure'].reject(Error('Current list failure'))")
    await wait("document.body.textContent.includes('Current list failure') && document.querySelector('section[aria-label=模組搜尋結果]').getAttribute('aria-busy')==='false'")
    await assertCleared()

    await evaluate('window.__pendingLists={}')
    await click('重新載入')
    await wait("!!window.__pendingLists['state-current-failure']")
    await resolveCurrent('state-current-failure')

    await input('input[type=search]', 'state-old-rejection')
    await wait("!!window.__pendingLists['state-old-rejection']")
    await input('input[type=search]', 'state-pending-current')
    await wait("!!window.__pendingLists['state-pending-current']")
    assert.equal(await evaluate("window.__pendingLists['state-old-rejection'].signal.aborted"), true)
    await evaluate("window.__pendingLists['state-old-rejection'].reject(Error('Superseded failure'))")
    await settle()
    assert.equal(await evaluate("document.querySelector('section[aria-label=模組搜尋結果]').getAttribute('aria-busy')"), 'true')
    assert.equal(await evaluate("document.body.textContent.includes('Superseded failure')"), false)
    await resolveCurrent('state-pending-current')

    await input('input[type=search]', 'state-old-success')
    await wait("!!window.__pendingLists['state-old-success']")
    await input('input[type=search]', 'state-new-failure')
    await wait("!!window.__pendingLists['state-new-failure']")
    await evaluate("window.__pendingLists['state-new-failure'].reject(Error('New list failure'))")
    await wait("document.body.textContent.includes('New list failure') && document.querySelector('section[aria-label=模組搜尋結果]').getAttribute('aria-busy')==='false'")
    await evaluate("window.__pendingLists['state-old-success'].resolve(window.__stateResult)")
    await settle()
    await assertCleared()

    await evaluate('window.__pendingLists={}')
    await click('重新載入')
    await wait("!!window.__pendingLists['state-new-failure']")
    await resolveCurrent('state-new-failure')
    await evaluate("delete window.__pendingLists['state-new-failure']; window.dispatchEvent(new Event('focus'))")
    await wait("!!window.__pendingLists['state-new-failure'] && !window.__pendingLists['state-new-failure'].signal")
    await evaluate("window.__oldBackgroundRequest=window.__pendingLists['state-new-failure']")
    await input('input[type=search]', 'state-newest-success')
    await wait("!!window.__pendingLists['state-newest-success']")
    await resolveCurrent('state-newest-success')
    await evaluate("window.__oldBackgroundRequest.reject(Error('Superseded image refresh failure'))")
    await settle()
    assert.equal(await evaluate("document.body.textContent.includes('Superseded image refresh failure')"), false)
    assert.equal(await evaluate("document.body.textContent.includes('共 27 個模組')"), true)
    assert.equal(await evaluate("!!document.querySelector('nav[aria-label=提示詞分頁]')"), true)

    await new Promise(resolve=>setTimeout(resolve,5100))
    await evaluate("if(window.__pendingLists['state-newest-success']?.signal) delete window.__pendingLists['state-newest-success']; window.dispatchEvent(new Event('focus'))")
    await wait("!!window.__pendingLists['state-newest-success'] && !window.__pendingLists['state-newest-success'].signal")
    await evaluate("window.__pendingLists['state-newest-success'].reject(Error('Current image refresh failure'))")
    await wait("document.body.textContent.includes('Current image refresh failure')")
    await assertCleared()
    await evaluate('window.__stateApi.list=window.__stateList')
    await input('input[type=search]', '')
    await wait("document.querySelectorAll('article').length===12")
  })
  await check('320px library and mobile controls avoid horizontal overflow', async () => {
    await command('Emulation.setDeviceMetricsOverride', { width:320,height:780,deviceScaleFactor:1,mobile:true })
    await evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))')
    assert.equal(await evaluate('document.documentElement.scrollWidth <= innerWidth'), true)
  })
  await check('card selection has independent 44px keyboard controls and visible selected state', async () => {
    const rect = await evaluate("(() => { const b=document.querySelector('article button[aria-pressed]'); b.focus(); const r=b.getBoundingClientRect(); return {width:r.width,height:r.height,pressed:b.getAttribute('aria-pressed')} })()")
    assert.ok(rect.width >= 44 && rect.height >= 44)
    await command('Input.dispatchKeyEvent', {type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
    await command('Input.dispatchKeyEvent', {type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
    await wait(`document.querySelector('article button[aria-pressed]').getAttribute('aria-pressed')!==${JSON.stringify(rect.pressed)}`)
    assert.equal(await evaluate("!!document.querySelector('dialog')"), false)
    assert.equal(await evaluate("getComputedStyle(document.activeElement).outlineStyle !== 'none'"), true)
    await command('Input.dispatchKeyEvent', {type:'keyDown',key:' ',code:'Space',windowsVirtualKeyCode:32})
    await command('Input.dispatchKeyEvent', {type:'keyUp',key:' ',code:'Space',windowsVirtualKeyCode:32})
    await wait(`document.querySelector('article button[aria-pressed]').getAttribute('aria-pressed')===${JSON.stringify(rect.pressed)}`)
    await evaluate("document.querySelector('button[aria-label^=預覽]').focus()")
    await command('Input.dispatchKeyEvent', {type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,text:'\r'})
    await command('Input.dispatchKeyEvent', {type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13})
    await wait("!!document.querySelector('dialog pre')")
    for(let n=0;n<4;n++) {
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
      await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Tab',code:'Tab',windowsVirtualKeyCode:9})
      assert.equal(await evaluate("document.querySelector('dialog').matches(':modal') && (document.querySelector('dialog').contains(document.activeElement) || document.activeElement===document.body)"),true)
    }
    await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
    await wait("!document.querySelector('dialog')")
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')?.startsWith('預覽')"),true)
  })
  await check('intentionally empty Builder content has a clear message and remains blocked from copying', async () => {
    await click('開啟 Builder'); await wait("document.querySelectorAll('textarea').length===1")
    await evaluate("document.querySelector('.builder-disclosure').click()"); await input('textarea',''); await click('組合預覽')
    await wait("document.querySelector('pre').textContent==='內容已清空，可編輯模組或還原原文。'")
    assert.equal(await evaluate("[...document.querySelectorAll('button')].filter(e=>e.textContent==='複製完整提示詞').every(e=>e.disabled)"),true)
    await click('編輯模組'); await click('還原原文')
    await wait("document.querySelector('textarea').value.length>0")
    assert.equal(await evaluate("document.querySelector('pre').textContent===document.querySelector('textarea').value"),true)
    await click('加入模組'); await wait("document.querySelectorAll('article').length===12")
  })
  for(const [width,height] of [[1440,1000],[820,1180],[390,844],[320,780]]) {
    await check(`polished Library/preview/Builder layout at ${width}px`, async () => {
      await command('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:width<1024})
      await command('Page.navigate',{url:base+'/modules'})
      await wait("document.querySelectorAll('article').length===12")
      await evaluate("document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))")
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
      assert.equal(await evaluate("[...document.querySelectorAll('article button[aria-pressed]')].filter(b=>b.getClientRects().length).every(b=>{const r=b.getBoundingClientRect();return r.width>=44&&r.height>=44})"),true)
      if(width===320) {
        assert.equal(await evaluate("getComputedStyle(document.querySelector('.module-card-body')).display"),'none')
        const original = await evaluate("document.querySelector('article .module-card-type').textContent")
        for(const text of ['UnbrokenTagNameThatNeedsToWrapAtSmallWidth','很長的標籤名稱'.repeat(5)]) {
          await evaluate(`document.querySelector('article .module-card-type').textContent=${JSON.stringify(text)}`)
          assert.equal(await evaluate("document.querySelector('article .module-card-type').scrollWidth<=document.querySelector('article .module-card-type').clientWidth+1"),true)
          assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
        }
        await evaluate(`document.querySelector('article .module-card-type').textContent=${JSON.stringify(original)}`)
      }
      await evaluate('window.scrollTo(0,0)')
      let shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-library-${width}.png`),Buffer.from(shot.data,'base64'))
      if(width<1024) {
        await evaluate("document.querySelector('article h2').scrollIntoView({block:'center'})")
        shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-cards-${width}.png`),Buffer.from(shot.data,'base64'))
        await evaluate('window.scrollTo(0,0)')
      }
      await evaluate("document.querySelector('button[aria-label^=預覽]').click()")
      await wait("!!document.querySelector('dialog pre')")
      assert.equal(await evaluate("document.querySelector('dialog').scrollWidth<=document.querySelector('dialog').clientWidth"),true)
      shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-preview-${width}.png`),Buffer.from(shot.data,'base64'))
      if(width<1024) {
        await evaluate("document.querySelector('dialog').scrollTop=document.querySelector('dialog').scrollHeight")
        shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-preview-content-${width}.png`),Buffer.from(shot.data,'base64'))
      }
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27})
      await wait("!document.querySelector('dialog')")
      await click('開啟 Builder'); await wait("!!document.querySelector('textarea')"); await evaluate("document.querySelector('.builder-disclosure').click()")
      assert.equal(await evaluate('document.documentElement.scrollWidth<=innerWidth'),true)
      if(width<1024) {
        const editHeight=await evaluate("document.querySelector('#builder-panel-edit').getBoundingClientRect().height")
        await click('組合預覽'); await click('編輯模組')
        assert.equal(await evaluate("getComputedStyle(document.querySelector('#builder-panel-edit')).display!=='none'"),true)
        assert.ok(editHeight>0)
      }
      await evaluate('window.scrollTo(0,0)')
      shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-builder-${width}.png`),Buffer.from(shot.data,'base64'))
      if(width<1024) {
        await evaluate('window.scrollTo(0,document.documentElement.scrollHeight)')
        assert.equal(await evaluate("document.querySelector('textarea').getBoundingClientRect().bottom <= [...document.querySelectorAll('button')].filter(e=>e.textContent==='複製完整提示詞'&&e.getBoundingClientRect().height>0).at(-1).getBoundingClientRect().top"),true)
        shot=await command('Page.captureScreenshot',{format:'png'}); await writeFile(join(screenshotDir,`after-builder-controls-${width}.png`),Buffer.from(shot.data,'base64'))
      }
    })
  }

  const pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
  const shot = async name => {await pause(420);const image=await command('Page.captureScreenshot',{format:'png'});await writeFile(join(screenshotDir,name+'.png'),Buffer.from(image.data,'base64'))}
  const setTheme = async theme => {
    await evaluate('document.querySelector("button[aria-label=網站配色]").click()');await wait('document.querySelector(".archive-theme-dialog")?.matches(":modal")')
    await evaluate('document.querySelector("[data-palette='+theme+']").click()');await wait('document.documentElement.dataset.theme==='+JSON.stringify(theme)+'&&!document.querySelector(".archive-theme-dialog")');await pause(250)
  }
  await command('Page.navigate',{url:base+'/modules'});await wait('document.querySelectorAll("article").length===12')
  await check('approved Library and Preview fit all five widths, preserve focus and expose independent touch actions',async()=>{
    for(const [width,columns] of [[320,2],[390,2],[820,2],[1280,3],[1728,4]]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<640});await evaluate('scrollTo(0,0);document.activeElement?.blur()');await pause(60)
      const result=await evaluate('(()=>{const h=document.querySelector(".site-header").getBoundingClientRect(),nav=document.querySelector(".archive-sidebar a").getBoundingClientRect();return{columns:getComputedStyle(document.querySelector(".module-grid")).gridTemplateColumns.split(" ").length,overflow:document.documentElement.scrollWidth>innerWidth,nav:nav.top,header:h.bottom,targets:[...document.querySelectorAll(".module-card button")].filter(b=>b.getClientRects().length).every(b=>{const r=b.getBoundingClientRect();return r.height>=44&&r.width>=44}),nested:document.querySelectorAll("button button").length,copy:document.querySelectorAll("article .module-copy").length}})()')
      assert.equal(result.columns,columns);assert.equal(result.overflow,false);assert.equal(result.targets,true);assert.equal(result.nested,0);assert.equal(result.copy,0);assert.ok(result.nav>=result.header-1,JSON.stringify(result))
      await shot('module-library-'+width)
      await evaluate('document.querySelector("button[aria-label^=預覽]").focus();document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")')
      assert.equal(await evaluate('document.querySelector(".module-preview").scrollWidth>document.querySelector(".module-preview").clientWidth'),false)
      assert.equal(await evaluate('document.querySelector(".module-preview").contains(document.activeElement)'),true)
      const composition=await evaluate('(()=>{const image=document.querySelector(".module-preview .module-visual-image").getBoundingClientRect(),info=document.querySelector(".module-preview-information").getBoundingClientRect(),heading=document.querySelector(".module-preview-heading").getBoundingClientRect();return {image:{top:image.top,bottom:image.bottom,left:image.left},infoLeft:info.left,headingTop:heading.top,objectFit:getComputedStyle(document.querySelector(".module-preview .module-visual-thumbnail")).objectFit,infoOverflow:getComputedStyle(document.querySelector(".module-preview-information")).overflowY}})()')
      assert.equal(composition.objectFit,'contain');if(width>=1024){assert.ok(composition.infoLeft<composition.image.left&&composition.image.top>=0&&composition.image.bottom<=1000)}else{assert.ok(composition.image.top<composition.headingTop);assert.equal(composition.infoOverflow,'visible')}
      await shot('module-preview-'+width)
      await evaluate('document.querySelector(".module-preview").scrollTop=document.querySelector(".module-preview").scrollHeight');await pause(60)
      assert.ok(await evaluate('document.querySelector(".module-preview-toolbar").getBoundingClientRect().top>=0'))
      await click('關閉');await wait('!document.querySelector(".module-preview")');assert.equal(await evaluate('document.activeElement.getAttribute("aria-label")?.startsWith("預覽")'),true)
    }
  })
  await check('all four themes style Module types and tags distinctly without resetting selections or adding Preview sound',async()=>{
    await evaluate('window.__savedAudio=window.AudioContext;window.__moduleAudio=0;window.AudioContext=class{constructor(){window.__moduleAudio++;throw Error("Unexpected Module sound")}};window.__retainedCard=document.querySelector("article");void 0')
    for(const theme of ['editorial','pastel-lavender','pastel-blush','pastel-mint']){
      for(const width of [1280,390]){
        await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:width<640});await setTheme(theme);await evaluate('scrollTo(0,0);document.activeElement?.blur()')
        assert.equal(await evaluate('window.__retainedCard===document.querySelector("article")'),true)
        const chips=await evaluate('[...document.querySelectorAll("article .module-chip")].slice(0,2).map(c=>({color:getComputedStyle(c).color,radius:getComputedStyle(c).borderRadius}))')
        assert.notEqual(chips[0].color,chips[1].color);assert.ok(chips.every(c=>c.radius==='999px'))
        await shot('modules-'+theme+'-'+(width===1280?'desktop':'mobile'))
        await evaluate('document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")')
        await shot('preview-'+theme+'-'+(width===1280?'desktop':'mobile'))
        await click('關閉');await wait('!document.querySelector(".module-preview")')
      }
    }
    assert.equal(await evaluate('window.__moduleAudio'),0);await evaluate('window.AudioContext=window.__savedAudio')
  })
  await check('Module search handles native IME and URL Back/Forward; Preview handles long and missing content with exact Copy',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:320,height:1000,deviceScaleFactor:1,mobile:true});await evaluate('document.querySelector("input[aria-label=搜尋模組]").focus()')
    await command('Input.imeSetComposition',{text:'a',selectionStart:1,selectionEnd:1});await pause(350);assert.equal(await evaluate('new URLSearchParams(location.search).get("q")'),null)
    await command('Input.insertText',{text:'啊'});await wait('new URLSearchParams(location.search).get("q")==="啊"');assert.equal(await evaluate('document.querySelector("input[aria-label=搜尋模組]").value'),'啊')
    await evaluate('document.querySelector("button[aria-label=清除搜尋]").click()');await wait('document.querySelectorAll("article").length===12')
    await click('全部類型');await click('光線');await wait('new URLSearchParams(location.search).get("type")==="Lighting"')
    await click('全部標籤');await click('電影感');await click('完成');await wait('new URLSearchParams(location.search).getAll("tag").length===1')
    await evaluate('history.back()');await wait('new URLSearchParams(location.search).getAll("tag").length===0');assert.equal(await evaluate('new URLSearchParams(location.search).get("type")'),'Lighting')
    await evaluate('history.forward()');await wait('new URLSearchParams(location.search).getAll("tag").length===1');await click('清除篩選');await wait('document.querySelectorAll("article").length===12')
    const text='  原始內容\t\r\n\r\n保留中文、日本語、空白與換行。  \n'
    await evaluate('(async()=>{const {publicModules:api}=await import(performance.getEntriesByType("resource").find(r=>new URL(r.name).pathname==="/src/lib/publicModules.ts").name);window.__designApi=api;window.__designDetail=api.detail;api.detail=async(...a)=>{const r=await window.__designDetail(...a);return{...r,data:{...r.data,name:"LongUnbrokenModuleName".repeat(5),description:"很長的描述，仍需保持可讀性。".repeat(20),content:'+JSON.stringify(text)+',module_images:[]}}};Object.defineProperty(navigator.clipboard,"writeText",{configurable:true,value:async v=>{window.__designCopy=v}})})()')
    await evaluate('document.querySelector("button[aria-label^=預覽]").focus();document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")');await shot('module-preview-long-320')
    assert.equal(await evaluate('document.querySelector(".module-preview").scrollWidth>innerWidth'),false);await click('複製模組原文');await wait('document.querySelector(".module-copy-status").textContent==="已複製模組原文"');assert.equal(await evaluate('window.__designCopy'),text)
    await click('關閉');await wait('!document.querySelector(".module-preview")')
    await evaluate('window.__designApi.detail=async(...a)=>{const r=await window.__designDetail(...a);return{...r,data:{...r.data,content:undefined,module_images:[]}}}')
    await evaluate('document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-content-unavailable")');assert.equal(await evaluate('document.querySelector(".module-copy").disabled'),true);await click('關閉');await wait('!document.querySelector(".module-preview")')
    await evaluate('window.__designApi.detail=window.__designDetail');await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]})
    await evaluate('document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")');await wait('matchMedia("(prefers-reduced-motion:reduce)").matches')
    assert.ok(await evaluate('parseFloat(getComputedStyle(document.querySelector(".module-preview")).animationDuration)<.001'));await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await command('Input.dispatchKeyEvent',{type:'keyUp',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait('!document.querySelector(".module-preview")');await command('Emulation.setEmulatedMedia',{features:[]})
  })

  await command('Page.navigate',{url:base+'/modules'});await wait('document.querySelectorAll("article").length===12')
  await check('image-first cards open from main content while Builder remains independent; image-less modules have no placeholder',async()=>{
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true})
    await evaluate('document.querySelector("article .module-card-open").focus();document.querySelector("article .module-card-open").click()');await wait('document.querySelector(".module-preview pre")')
    assert.equal(await evaluate('document.querySelector(".module-expand").getAttribute("aria-expanded")'),'false')
    const full=await evaluate('document.querySelector(".module-preview pre").textContent');await evaluate('window.__disclosureCalls=0;Object.defineProperty(navigator.clipboard,"writeText",{configurable:true,value:async text=>{window.__disclosureCalls++;window.__disclosureCopy=text}})');await click('複製模組原文');await wait('window.__disclosureCalls===1');assert.equal(await evaluate('window.__disclosureCopy'),full);assert.equal(await evaluate('getComputedStyle(document.querySelector(".module-preview pre")).maskImage.includes("linear-gradient")'),true);await click('展開完整內容');await click('複製模組原文');await wait('window.__disclosureCalls===2');assert.equal(await evaluate('window.__disclosureCopy'),full);assert.equal(await evaluate('document.querySelector(".module-preview pre").textContent'),full);await shot('preview-expanded-390');await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});await shot('preview-expanded-1280');await click('收合完整內容');await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await click('關閉');await wait('!document.querySelector(".module-preview")')
    assert.equal(await evaluate('document.activeElement.className'),'module-card-open')
    assert.equal(await evaluate('(()=>{const card=[...document.querySelectorAll("article")].find(a=>a.textContent.includes("無參考圖片"));return !!card&&!card.querySelector("img")&&!card.querySelector(".module-card-reference")})()'),true)
  })
  await check('authorized original waits behind decoded thumbnail, failure retains preview, retry recovers and image switches discard stale pixels',async()=>{
    await evaluate('(async()=>{const {publicModules:api}=await import(performance.getEntriesByType("resource").find(r=>new URL(r.name).pathname==="/src/lib/publicModules.ts").name);window.__r1Api=api;window.__r1Detail=api.detail;window.__r1Images=api.images;window.__r1List=api.list;api.list=async(...a)=>{const r=await window.__r1List(...a);return{...r,data:r.data.map(row=>({...row,module_images:row.module_images.map((image,i)=>({...image,url:location.origin+(i?"/r1-failed.svg":"/r1-original.svg")}))}))}};api.images=async()=>({data:{module_images:window.__r1Refs}});api.detail=async(...a)=>{const r=await window.__r1Detail(...a);window.__r1Refs=r.data.module_images.map((image,i)=>({...image,url:location.origin+(i?"/r1-failed.svg":"/r1-original.svg")}));return {...r,data:{...r.data,module_images:window.__r1Refs}}};history.replaceState(history.state,"","/modules?sort=newest");dispatchEvent(new PopStateEvent("popstate"));void 0})()')
    await wait('document.querySelectorAll("article[data-module-id]").length===12');await pause(60)
    await evaluate('document.querySelector("button[aria-label^=預覽]").focus();document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-visual-original")');await wait('document.querySelector(".module-preview .module-visual-thumbnail").classList.contains("is-loaded")')
    assert.ok(delayedImages.length>0);assert.equal(await evaluate('document.querySelector(".module-visual-original").classList.contains("is-loaded")'),false);assert.equal(await evaluate('!!document.querySelector(".module-decoded-preview canvas")'),true);await shot('preview-original-delayed-390')
    const body=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="600" height="750"><rect width="600" height="750" fill="#78958a"/></svg>').toString('base64')
    while(delayedImages.length){const msg=delayedImages.shift();await send('Fetch.fulfillRequest',{requestId:msg.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/svg+xml'}],body},msg.sessionId)}
    await wait('document.querySelector(".module-visual-original").classList.contains("is-loaded")')
    await click('參考圖片 2');await wait('!!document.querySelector(".module-preview button[aria-label=重試圖片]")');assert.ok(failedImages.length>0);assert.equal(await evaluate('!!document.querySelector(".module-decoded-preview canvas")'),false);assert.equal(await evaluate('document.querySelector(".module-preview .module-visual-thumbnail").classList.contains("is-loaded")'),true);await shot('preview-original-failed-390');recoverOriginal=true;await click('重試圖片');await wait('document.querySelector(".module-visual-original").classList.contains("is-loaded")');assert.equal(await evaluate('document.querySelector(".module-preview .module-visual-thumbnail").classList.contains("is-loaded")'),true)
    await click('參考圖片 1');await wait('document.querySelector(".module-visual-original")');await wait('document.querySelector(".module-visual-thumbnail").classList.contains("is-loaded")')
    await click('關閉');await wait('!document.querySelector(".module-preview")');await evaluate('window.__r1Api.detail=window.__r1Detail;window.__r1Api.images=window.__r1Images;window.__r1Api.list=window.__r1List')
    while(delayedImages.length){const msg=delayedImages.shift();await send('Fetch.failRequest',{requestId:msg.params.requestId,errorReason:'Aborted'},msg.sessionId).catch(()=>{})}
  })
  await check('hero opens and reverses once, falls back without an origin, and skips transforms for reduced motion',async()=>{
    await evaluate('scrollTo(0,0);document.querySelector("article img").scrollIntoView({block:"center"});document.querySelector("button[aria-label^=預覽]").focus();document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-transition-image canvas")')
    assert.equal(await evaluate('document.querySelector(".module-transition-image").getAnimations().length'),1);const originalScroll=await evaluate('scrollY');await shot('preview-hero-open-390')
    await click('關閉');await wait('document.querySelector(".module-preview")?.dataset.reversing==="true"');await click('關閉');await wait('!document.querySelector(".module-preview")');assert.ok(Math.abs(await evaluate('scrollY')-originalScroll)<2)
    await evaluate('document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")');await pause(380)
    await evaluate('window.__origin=document.querySelector("article");window.__origin.style.display="none"');await click('關閉');assert.equal(await evaluate('document.querySelector(".module-preview")?.dataset.reversing'),undefined);await wait('!document.querySelector(".module-preview")');assert.equal(await evaluate('document.activeElement.id'),'main-content');await evaluate('window.__origin.style.display=""')
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await evaluate('document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")');assert.equal(await evaluate('document.querySelector(".module-transition-image").getAnimations().length'),0);await click('關閉');await wait('!document.querySelector(".module-preview")');await command('Emulation.setEmulatedMedia',{features:[]})
  })

  await check('mixed ratios remain natural and uncropped in ordered Masonry, and image-less Preview stays text-only',async()=>{
    await evaluate(`(async()=>{const api=window.__r1Api;window.__ratioList=api.list;const result=await api.list(new URLSearchParams());window.__ratioNames=result.data.slice(0,3).map(r=>r.name);api.list=async()=>({...result,pagination:{...result.pagination,total:3},data:result.data.slice(0,3).map((r,i)=>({...r,module_images:r.module_images.slice(0,1).map(image=>({...image,thumbnail_url:"data:image/svg+xml,"+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+[450,900,600][i]+'" height="600"><rect width="100%" height="100%" fill="#c3d3c9"/></svg>')}))}))});history.pushState({},"","/modules?q=ratio-check");dispatchEvent(new PopStateEvent("popstate"));void 0})()`)
    await wait('document.querySelectorAll("article").length===3');await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});await wait('[...document.querySelectorAll("article .module-visual-image")].every(n=>n.dataset.ready==="true")')
    assert.deepEqual(await evaluate('[...document.querySelectorAll("article h2")].map(n=>n.textContent)'),await evaluate('window.__ratioNames'))
    assert.equal(await evaluate('[...document.querySelectorAll("article img")].every(img=>{const frame=img.parentElement.getBoundingClientRect();return Math.abs(frame.width/frame.height-img.naturalWidth/img.naturalHeight)<.01&&getComputedStyle(img).objectFit==="contain"})'),true);await shot('library-mixed-ratios-1280')
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await shot('library-mixed-ratios-390');assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'),false)
    await evaluate('window.__r1Api.list=window.__ratioList');await click('清除篩選');await wait('document.querySelectorAll("article").length===12')
    await evaluate('[...document.querySelectorAll("article")].find(a=>!a.querySelector("img")).querySelector(".module-card-open").click()');await wait('document.querySelector(".module-preview pre")');assert.equal(await evaluate('document.querySelector(".module-preview img")'),null);assert.equal(await evaluate('document.querySelector(".module-expand")'),null);await shot('preview-no-image-390');await click('關閉');await wait('!document.querySelector(".module-preview")')
  })

  await check('later Module authorization refusal clears content, decoded preview and transient hero pixels',async()=>{
    await evaluate('(async()=>{const {PublicModuleError}=await import(performance.getEntriesByType("resource").find(r=>new URL(r.name).pathname==="/src/lib/publicModuleApi.ts").name);window.__denialImages=window.__r1Api.images;window.__r1Api.images=async()=>{throw new PublicModuleError("Unavailable",404)};void 0})()')
    await evaluate('document.querySelector("button[aria-label^=預覽]").focus();document.querySelector("button[aria-label^=預覽]").click()');await wait('document.querySelector(".module-preview pre")');await evaluate('dispatchEvent(new Event("focus"))');await wait('document.querySelector(".module-preview").textContent.includes("模組已刪除、取消發佈或無法存取")')
    assert.equal(await evaluate('document.querySelector(".module-preview img,.module-preview canvas,.module-preview pre")'),null);await evaluate('window.__r1Api.images=window.__denialImages');await click('重新載入');await wait('document.querySelector(".module-preview pre")');assert.equal(await evaluate('document.querySelector(".module-transition-image").getAnimations().length'),0);await click('關閉');await wait('!document.querySelector(".module-preview")')
  })
  const inPage = (fn,...args) => evaluate('('+fn.toString()+')(...'+JSON.stringify(args)+')')
  const r2Pause = ms => new Promise(resolve=>setTimeout(resolve,ms))
  const r2Shot = async name => {const r=await command('Page.captureScreenshot',{format:'png'});await writeFile(join(screenshotDir,name+'.png'),Buffer.from(r.data,'base64'))}
  await check('P0 hero begins before delayed detail resolves, retains the clicked thumbnail, and decodes the original independently',async()=>{
    await command('Page.navigate',{url:base+'/modules'});await wait('document.querySelectorAll("article[data-module-id]").length===12');await wait('document.querySelector("article .module-visual-image").dataset.ready==="true"')
    await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false})
    await inPage(async()=>{
      const {publicModules:api}=await import('/src/lib/publicModules.ts');window.__r2Api=api;window.__r2List=api.list;window.__r2Detail=api.detail
      api.list=async(...args)=>{const r=await window.__r2List(...args);return{...r,data:r.data.map(row=>({...row,module_images:row.module_images.map(image=>({...image,url:location.origin+'/r2-original.svg'+(window.__r2Variant||'')}))}))}}
      api.detail=async(id,signal)=>{const r=await window.__r2Detail(id,signal);if(signal?.aborted)throw new DOMException('Aborted','AbortError');return new Promise((resolve,reject)=>{window.__r2Pending={signal,resolve:()=>{window.__r2ResolvedAt=performance.now();resolve({...r,data:{...r.data,module_images:r.data.module_images.map(image=>({...image,url:location.origin+'/r2-original.svg'+(window.__r2Variant||'')}))}})}};signal?.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError')),{once:true})})}
      window.__r2Hero=[];window.__nativeAnimate=Element.prototype.animate;Element.prototype.animate=function(...args){if(this.classList.contains('module-transition-image'))window.__r2Hero.push(performance.now());return window.__nativeAnimate.apply(this,args)}
      history.replaceState(history.state,'','/modules?sort=newest');dispatchEvent(new PopStateEvent('popstate'))
    })
    await wait('document.querySelectorAll("article[data-module-id]").length===12');await r2Pause(60)
    await inPage(()=>{document.querySelector('button[aria-label^=預覽]').focus();window.__r2Click=performance.now();document.querySelector('button[aria-label^=預覽]').click();window.__r2Dialog=document.querySelector('.module-preview');window.__r2Stage=document.querySelector('.module-preview .module-visual-image')})
    await wait('window.__r2Pending && document.querySelector(".module-transition-image canvas")');await inPage(()=>{window.__r2Dialog=document.querySelector('.module-preview');window.__r2Stage=document.querySelector('.module-preview .module-visual-image')})
    assert.equal(await evaluate('document.querySelector(".module-transition-image").getAnimations().filter(a=>a.playState==="running").length'),1)
    assert.equal(await evaluate('document.querySelector(".module-preview h2").textContent'),'山林旅人');assert.equal(await evaluate('document.querySelector(".module-copy").disabled'),true)
    assert.equal(await evaluate('!!document.querySelector(".module-preview .module-decoded-preview canvas")'),true);assert.equal(await evaluate('document.querySelector(".module-preview pre")'),null)
    await r2Shot('opening-delayed-1280-start');await r2Pause(100);await r2Shot('opening-delayed-1280-middle');await r2Pause(300);await r2Shot('opening-delayed-1280-waiting')
    assert.equal(await evaluate('window.__r2ResolvedAt'),undefined);assert.ok(delayedImages.length>0)
    const heroCount=await evaluate('window.__r2Hero.length');await inPage(()=>window.__r2Pending.resolve());await wait('document.querySelector(".module-preview pre")')
    assert.equal(await evaluate('window.__r2Dialog===document.querySelector(".module-preview")&&window.__r2Stage===document.querySelector(".module-preview .module-visual-image")'),true)
    assert.equal(await evaluate('window.__r2Hero.length'),heroCount);assert.equal(await evaluate('window.__r2Hero[0]<window.__r2ResolvedAt'),true)
    assert.equal(await evaluate('document.querySelector(".module-visual-original").classList.contains("is-loaded")'),false)
    const body=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500"><rect width="1200" height="1500" fill="#78958a"/></svg>').toString('base64')
    while(delayedImages.length){const msg=delayedImages.shift();await send('Fetch.fulfillRequest',{requestId:msg.params.requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'image/svg+xml'}],body},msg.sessionId)}
    await wait('document.querySelector(".module-visual-original").classList.contains("is-loaded")');await r2Pause(240)
    assert.equal(await evaluate('document.querySelector(".module-visual-original").naturalWidth'),1200)
    const timing=await inPage(()=>({heroStartAfterClickMs:window.__r2Hero[0]-window.__r2Click,detailResolvedAfterClickMs:window.__r2ResolvedAt-window.__r2Click}));console.log('DELAYED HERO '+JSON.stringify(timing));await writeFile(join(screenshotDir,'delayed-hero.json'),JSON.stringify(timing,null,2))
    await click('關閉');await wait('document.querySelector(".module-preview")?.dataset.reversing==="true"');await wait('!document.querySelector(".module-preview")')
    await command('Emulation.setDeviceMetricsOverride',{width:390,height:1000,deviceScaleFactor:1,mobile:true});await inPage(()=>{window.__r2Variant='?mobile';history.replaceState(history.state,'','/modules?sort=newest&page=1');dispatchEvent(new PopStateEvent('popstate'))});await wait('document.querySelectorAll("article[data-module-id]").length===12');await r2Pause(60);await inPage(()=>{window.__r2ResolvedAt=undefined;document.querySelector('button[aria-label^=預覽]').focus();document.querySelector('button[aria-label^=預覽]').click()});await wait('document.querySelector(".module-transition-image canvas")');await r2Shot('opening-delayed-390-start');await r2Pause(380);await r2Shot('opening-delayed-390-waiting')
    assert.equal(await evaluate('window.__r2ResolvedAt'),undefined);await click('關閉');await wait('!document.querySelector(".module-preview")');assert.equal(await evaluate('window.__r2Pending.signal.aborted'),true)
    await command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});await inPage(()=>{window.__r2Pending.resolve();document.querySelector('button[aria-label^=預覽]').focus();document.querySelector('button[aria-label^=預覽]').click()});await wait('window.__r2Pending&&!window.__r2Pending.signal.aborted&&document.querySelector(".module-preview .module-decoded-preview canvas")');assert.equal(await evaluate('document.querySelector(".module-transition-image").getAnimations().length'),0);assert.equal(await evaluate('document.querySelector(".module-preview pre")'),null);await r2Shot('opening-delayed-reduced-390');await click('關閉');await wait('!document.querySelector(".module-preview")');await command('Emulation.setEmulatedMedia',{features:[]});await inPage(()=>{window.__r2Api.list=window.__r2List;window.__r2Api.detail=window.__r2Detail;Element.prototype.animate=window.__nativeAnimate})
    await r2Pause(50);assert.equal(await evaluate('document.querySelector(".module-preview")'),null)
    while(delayedImages.length){const msg=delayedImages.shift();await send('Fetch.failRequest',{requestId:msg.params.requestId,errorReason:'Aborted'},msg.sessionId).catch(()=>{})}
  })
  await check('focus and timer signing refresh metadata without browser reload, card remount or redundant decoded-image downloads',async()=>{
    const {identifier}=await command('Page.addScriptToEvaluateOnNewDocument',{source:'window.__refreshTicks=new Map();const set=window.setInterval,clear=window.clearInterval;window.setInterval=(fn,ms,...args)=>{const id=set(fn,ms,...args);if(ms===45000)window.__refreshTicks.set(id,fn);return id};window.clearInterval=id=>{window.__refreshTicks.delete(id);clear(id)}'})
    await command('Page.navigate',{url:base+'/modules'});await wait('document.querySelectorAll("article[data-module-id]").length===12');await wait('document.querySelector("article .module-visual-image").dataset.ready==="true"')
    await inPage(async()=>{const{publicModules:api}=await import('/src/lib/publicModules.ts');window.__refreshApi=api;window.__refreshList=api.list;window.__refreshCount=0;window.__imageLoads=0;window.__refreshOrigin=performance.timeOrigin;window.__refreshCard=document.querySelector('article[data-module-id]');window.__refreshImage=window.__refreshCard.querySelector('img');window.__refreshSource=window.__refreshImage.getAttribute('src');window.__refreshImage.addEventListener('load',()=>window.__imageLoads++);api.list=async(...a)=>{window.__refreshCount++;const r=await window.__refreshList(...a);return {...r,data:r.data.map(row=>({...row,module_images:row.module_images.map(image=>({...image,thumbnail_url:image.thumbnail_url+'#signature='+window.__refreshCount,url:image.url+'#signature='+window.__refreshCount}))}))}};dispatchEvent(new Event('focus'));dispatchEvent(new Event('focus'));dispatchEvent(new Event('focus'))})
    await wait('window.__refreshCount===1');await r2Pause(100)
    assert.equal(await evaluate('window.__refreshCard===document.querySelector("article[data-module-id]")&&window.__refreshImage===document.querySelector("article[data-module-id] img")'),true)
    assert.equal(await evaluate('window.__refreshSource===window.__refreshImage.getAttribute("src")&&window.__imageLoads===0&&performance.timeOrigin===window.__refreshOrigin'),true)
    await r2Pause(5100);await inPage(()=>[...new Set(window.__refreshTicks.values())].forEach(fn=>fn()));await wait('window.__refreshCount===2');await r2Pause(80)
    assert.equal(await evaluate('window.__imageLoads===0&&performance.timeOrigin===window.__refreshOrigin&&performance.getEntriesByType("navigation").length===1'),true)
    console.log('REFRESH DIAGNOSTIC '+JSON.stringify(await inPage(()=>({signingListRequests:window.__refreshCount,decodedImageReloads:window.__imageLoads,documentReloaded:performance.timeOrigin!==window.__refreshOrigin,cardRemounted:window.__refreshCard!==document.querySelector('article[data-module-id]')}))))
    await inPage(()=>{window.__refreshApi.list=window.__refreshList});await command('Page.removeScriptToEvaluateOnNewDocument',{identifier})
  })
  await check('Sort uses the existing filter dialog; frosted Builder overlays remain independent at 320px and 390px',async()=>{
    await command('Page.navigate',{url:base+'/modules'});await wait('document.querySelectorAll("article[data-module-id]").length===12')
    for(const width of [320,390]){
      await command('Emulation.setDeviceMetricsOverride',{width,height:1000,deviceScaleFactor:1,mobile:true});await r2Pause(60)
      await click('最新加入');await wait('document.querySelector("dialog[aria-label=選擇排序]")?.matches(":modal")')
      assert.equal(await evaluate('document.querySelectorAll(".module-sort select").length'),0);assert.equal(await evaluate('document.querySelector("dialog").textContent.includes("全部排序")'),false)
      assert.equal(await evaluate('(()=>{const r=document.querySelector("dialog").getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()'),true);await r2Pause(200);await r2Shot('sort-'+width)
      await command('Input.dispatchKeyEvent',{type:'keyDown',key:'Escape',code:'Escape',windowsVirtualKeyCode:27});await wait('!document.querySelector("dialog")');assert.equal(await evaluate('document.activeElement.closest(".module-sort")!==null'),true)
      const action=await inPage(()=>{document.querySelector('article[data-module-id]').scrollIntoView({block:'center'});const b=document.querySelector('article .module-card-select'),r=b.getBoundingClientRect(),frame=b.parentElement.getBoundingClientRect();return{x:r.x+r.width/2,y:r.y+r.height/2,width:r.width,height:r.height,top:r.top-frame.top,pressed:b.getAttribute('aria-pressed'),radius:getComputedStyle(b).borderRadius}})
      assert.ok(action.width>=44&&action.height>=44&&Math.abs(action.top-12)<1);assert.equal(action.radius,'50%')
      for(let i=0;i<2;i++){await command('Input.dispatchMouseEvent',{type:'mousePressed',x:action.x,y:action.y,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:action.x,y:action.y,button:'left',clickCount:1});assert.equal(await evaluate('document.querySelector(".module-preview")'),null)}
      assert.equal(await evaluate('document.querySelector("article .module-card-select").getAttribute("aria-pressed")'),action.pressed);assert.equal(await evaluate('document.documentElement.scrollWidth>innerWidth'),false)
    }
    await click('最新加入');await click('名稱');await wait('new URLSearchParams(location.search).get("sort")==="name"');await click('名稱');await click('最新加入');await wait('new URLSearchParams(location.search).get("sort")==="newest"');await wait('document.querySelectorAll("article[data-module-id]").length===12')
    await inPage(()=>{document.querySelector('button[aria-label^=預覽]').focus();document.querySelector('button[aria-label^=預覽]').click()});await wait('document.querySelector(".module-preview pre")');await inPage(()=>history.back());await wait('!document.querySelector(".module-preview")&&new URLSearchParams(location.search).get("sort")==="name"');await wait('document.querySelectorAll("article[data-module-id]").length===12');await command('Emulation.setDeviceMetricsOverride',{width:1280,height:1000,deviceScaleFactor:1,mobile:false});await inPage(()=>{document.querySelector('button[aria-label^=預覽]').focus();document.querySelector('button[aria-label^=預覽]').click()});await wait('document.querySelector(".module-preview pre")');await command('Input.dispatchMouseEvent',{type:'mousePressed',x:4,y:4,button:'left',clickCount:1});await command('Input.dispatchMouseEvent',{type:'mouseReleased',x:4,y:4,button:'left',clickCount:1});await wait('!document.querySelector(".module-preview")')
  })
  await check('Module upload reuses the exact Gallery 960px quality-80 WebP codec, preserves originals and uses existing private paths',async()=>{
    const comparison=await inPage(async()=>{
      const{stageModuleImage}=await import('/src/lib/modulesApi.ts'),{browserThumbnailCodec}=await import('/src/lib/galleryThumbnails.ts'),{thumbnailSize}=await import('/src/lib/galleryThumbnailModel.ts');const results=[]
      for(const[width,height]of[[2200,1000],[1000,2200],[400,400]]){
        const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;const context=canvas.getContext('2d'),gradient=context.createLinearGradient(0,0,width,height);gradient.addColorStop(0,'#2f6f64');gradient.addColorStop(1,'#eee8da');context.fillStyle=gradient;context.fillRect(0,0,width,height)
        const file=new File([await new Promise(resolve=>canvas.toBlob(resolve,'image/png'))],'synthetic.png',{type:'image/png'}),uploads=[]
        window.__moduleStorage={storage:{from:bucket=>({upload:async(path,blob,options)=>{uploads.push({bucket,path,blob,options});return{data:{path},error:null}},remove:async()=>{throw Error('Unexpected cleanup')}})}}
        const id='00000000-0000-4000-8000-000000000001',result=await stageModuleImage(id,file),expected=await browserThumbnailCodec.encode(file,thumbnailSize(width,height)),thumb=uploads[1].blob,size=await browserThumbnailCodec.dimensions(thumb)
        const digest=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].join(',')
        results.push({source:[width,height],thumbnail:[size.width,size.height],matchesGallery:await digest(thumb)===await digest(expected),originalUnchanged:uploads[0].blob===file&&await digest(uploads[0].blob)===await digest(file),privatePaths:uploads.every(u=>u.bucket==='module-images-private')&&result.storage_path===id+'/'+result.id+'/original'&&result.thumbnail_path===id+'/'+result.id+'/thumbnail',mime:thumb.type,bytes:thumb.size})
      }
      delete window.__moduleStorage;return results
    })
    assert.deepEqual(comparison.map(r=>r.thumbnail),[[960,436],[436,960],[400,400]]);assert.ok(comparison.every(r=>r.matchesGallery&&r.originalUnchanged&&r.privatePaths&&r.mime==='image/webp'));console.log('THUMBNAIL CODEC '+JSON.stringify(comparison));await writeFile(join(screenshotDir,'thumbnail-codec.json'),JSON.stringify(comparison,null,2))
  })

  assert.deepEqual(errors, [])
  console.log(`Browser QA: ${count} passed; screenshots: ${screenshotDir}`)
} finally {
  clearTimeout(timeout)
  socket?.close()
  browser.kill()
}
