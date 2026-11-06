// Offline Edge/CDP regression checks for the shared mobile Detail presentation.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { once } from 'node:events'

const [base, out] = process.argv.slice(2)
if (!base || !out || new URL(base).hostname !== '127.0.0.1') throw Error('Run through the loopback fixture server')
const profile = await mkdtemp(join(out, 'browser-profile-'))
const browser = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { windowsHide: true, env: { SystemRoot: 'C:/Windows', TEMP: profile, TMP: profile, PATH: 'C:/Windows/System32' }, stdio: ['ignore', 'ignore', 'pipe'] })
let socket, nextId = 0, holdOriginals = false
const pending = new Map(), errors = [], results = [], held = []
const first = '/prompts/20000000-0000-4000-8000-000000000001'
const second = '/prompts/20000000-0000-4000-8000-000000000003'
const privatePath = '/prompts/20000000-0000-4000-8000-000000000002'
const timer = setTimeout(() => { browser.kill(); throw Error('Mobile Detail checks timed out') }, 120000)
try {
  const endpoint = await new Promise((resolve, reject) => {
    let output = ''
    browser.stderr.on('data', data => { output += data; const match = output.match(/DevTools listening on (ws:\/\/\S+)/); if (match) resolve(match[1]) })
    browser.on('error', reject); browser.on('exit', code => reject(Error('Test browser exited ' + code)))
  })
  socket = new WebSocket(endpoint); await once(socket, 'open')
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++nextId; pending.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) })) })
  socket.addEventListener('message', event => {
    const m = JSON.parse(event.data)
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p?.reject(Error(m.error.message)) : p?.resolve(m.result) }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
    if (m.method === 'Fetch.requestPaused') {
      const local = m.params.request.url.startsWith(base + '/'), url = new URL(m.params.request.url)
      if (local && holdOriginals && url.pathname.startsWith('/api/gallery/images/') && !url.searchParams.has('variant')) { held.push(m); return }
      void send(local ? 'Fetch.continueRequest' : 'Fetch.failRequest', { requestId: m.params.requestId, ...(local ? {} : { errorReason: 'BlockedByClient' }) }, m.sessionId).catch(error => { if (!/interception/i.test(error.message)) errors.push(error.message) })
    }
  })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const command = (method, params = {}) => send(method, params, sessionId)
  await command('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] }); await command('Runtime.enable'); await command('Page.enable'); await command('Page.bringToFront')
  const evaluate = async expression => { const r = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true }); if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value }
  const inPage = (fn, ...args) => evaluate('(' + fn.toString() + ')(' + args.map(x => JSON.stringify(x)).join(',') + ')')
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const wait = async expression => { for (let i = 0; i < 220; i++) { if (await evaluate('Boolean(' + expression + ')')) return; await pause(30) } throw Error('Wait failed: ' + expression) }
  const check = async (name, fn) => { await fn(); results.push(name); console.log('PASS ' + name) }
  const rect = selector => inPage(s => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }, selector)
  const click = async selector => {
    await inPage(s => document.querySelector(s).scrollIntoView({ block: 'center' }), selector); await pause(40)
    const r = await rect(selector); assert(r.width > 0 && r.height > 0, 'Hidden ' + selector)
    const point = { x: r.x + r.width / 2, y: r.y + r.height / 2, button: 'left', clickCount: 1 }
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', ...point }); await command('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point })
  }
  const touch = async (selector, dx, dy, cancel = false) => {
    const r = await rect(selector), x = r.x + r.width / 2, y = r.y + Math.min(r.height / 2, 150)
    await command('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] }); await pause(25)
    for (let i = 1; i <= 5; i++) { await command('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + dx * i / 5, y: y + dy * i / 5, id: 1 }] }); await pause(20) }
    await command('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] }); await pause(60)
  }
  const viewport = async (width, height = 900) => { await command('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 768 }); await pause(80) }
  const home = "document.querySelectorAll('.gallery-card').length>3&&document.querySelector('.gallery-card img')?.naturalWidth>0"
  const ready = "window.__adminFixture&&document.querySelector('.detail-title')?.textContent===window.__adminFixture.prompts.find(p=>'/prompts/'+p.id===location.pathname)?.title"
  const loaded = "document.querySelector('.detail-main-image.is-loaded')&&" + ready
  const go = async (path, state = loaded) => { await inPage(() => { window.__beforeNavigation = true }); await command('Page.navigate', { url: base + path }); await wait('!window.__beforeNavigation&&(' + state + ')') }
  const close = async () => { await click('.detail-mobile-close'); await wait("location.pathname==='/'&&!document.querySelector('.gallery-detail-dialog')"); await wait(home) }
  const shot = async name => { await evaluate('document.fonts.ready'); await pause(220); const r = await command('Page.captureScreenshot', { format: 'png' }); await writeFile(join(out, name + '.png'), Buffer.from(r.data, 'base64')) }
  const presentation = () => inPage(() => {
    const dialog = document.querySelector('.gallery-detail-dialog'), shell = document.querySelector('.detail-shell'), image = document.querySelector('.detail-image-well'), close = document.querySelector('.detail-mobile-close'), r = close.getBoundingClientRect()
    assertSingleClose()
    function assertSingleClose() { if (document.querySelectorAll('.detail-mobile-close').length !== 1 || document.querySelector('.detail-return,.detail-dismiss-region')) throw Error('Duplicate or obsolete mobile close') }
    if (document.documentElement.scrollWidth > innerWidth || dialog.scrollWidth > dialog.clientWidth + 1) throw Error('Horizontal overflow')
    return { modal: shell.classList.contains('detail-shell-modal'), title: getComputedStyle(document.querySelector('.detail-title')).fontSize, padding: getComputedStyle(document.querySelector('.detail-information')).padding, imageWidth: image.getBoundingClientRect().width, imageHeight: image.getBoundingClientRect().height, surface: getComputedStyle(dialog).backgroundColor, close: [r.width, r.height], label: close.getAttribute('aria-label'), focus: document.activeElement === close }
  })
  const auth = value => inPage(async signIn => { const { supabase } = await import('/src/lib/supabase.ts'); if (signIn) await supabase.auth.signInWithPassword({ email: 'admin@example.invalid', password: 'synthetic-only' }); else await supabase.auth.signOut() }, value)
  const release = async () => { holdOriginals = false; for (const m of held.splice(0)) try { await command('Fetch.continueRequest', { requestId: m.params.requestId }) } catch (e) { if (!/interception/i.test(e.message)) throw e } }
  await command('Network.enable'); await command('Network.setCacheDisabled', { cacheDisabled: true }); await command('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 2 })

  for (const width of [320, 390, 427]) await check(width + 'px Gallery, refreshed and direct URLs share the mobile dialog and single 48px close', async () => {
    await viewport(width); await go('/', home); await click('.gallery-card-link'); await wait(loaded)
    const gallery = await presentation(); assert.deepEqual(gallery.close, [48, 48]); assert.equal(gallery.label, '關閉詳情'); assert.equal(gallery.focus, true)
    assert(await evaluate("!!document.querySelector('.detail-browse')"))
    if (width === 390) await shot('01-mobile-from-gallery')
    await inPage(() => { window.__beforeReload = true }); await command('Page.reload'); await wait('!window.__beforeReload&&' + loaded); assert.deepEqual(await presentation(), gallery)
    assert.equal(await evaluate("!!document.querySelector('.detail-browse')"), false)
    if (width === 390) await shot('02-mobile-refreshed-direct')
    await close(); await go(first); assert.deepEqual(await presentation(), gallery)
    assert.equal(await evaluate("!!document.querySelector('.detail-browse')||!!document.querySelector('.site-header')"), false)
    await close()
  })
  await check('Gallery filters, anchor focus and browser Back/Forward survive close; direct close replaces safely', async () => {
    await go('/?tag=t0&q=' + encodeURIComponent('光'), home); await click('.gallery-card-link'); await wait(loaded)
    const query = await evaluate("history.state.usr.galleryReturn.search")
    await close(); assert.equal(await evaluate('location.search.slice(1)'), query)
    await wait("document.activeElement.closest('.gallery-card')!==null")
    await evaluate('history.forward()'); await wait(loaded); await evaluate('history.back()'); await wait(home)
    await go(first); await close(); await evaluate('history.back()'); await pause(150)
    assert.equal(await evaluate('location.pathname'), '/')
    await evaluate('history.forward()'); await wait(home)
  })
  await check('no mobile handle or downward dismissal; vertical touch scrolling and bottom close remain usable', async () => {
    await go('/', home); await click('.gallery-card-link'); await wait(loaded)
    const before = await evaluate('location.pathname')
    await touch('.detail-toolbar', 0, 140); await touch('.detail-image-well', 0, 140)
    assert.equal(await evaluate('location.pathname'), before)
    assert.equal(await evaluate("!!document.querySelector('.detail-dismiss-region')"), false)
    await touch('.detail-image-well', 0, -220); await wait("document.querySelector('.gallery-detail-dialog').scrollTop>40")
    const r = await rect('.detail-mobile-close'); assert(r.y > 0 && r.y + r.height <= 900)
    await close()
  })
  await check('pending-original horizontal swipes navigate one Prompt; cancellation, image arrows and error retry stay coherent', async () => {
    holdOriginals = true; await go('/', home); await click('.gallery-card-link'); await wait(ready + "&&document.querySelector('.gallery-transition-image canvas')")
    await touch('.detail-image-well', 110, 1, true); assert.equal(await evaluate('location.pathname'), first)
    await touch('.detail-image-well', -120, 1); await wait("location.pathname==='" + second + "'&&" + ready)
    await wait("document.querySelector('.detail-thumbnail-preview.is-loaded')||document.querySelector('[data-preview-ready]')")
    assert.equal(await evaluate("document.querySelector('.detail-browse-count').textContent"), '2 / 9')
    assert.equal(await evaluate("!!document.querySelector('.gallery-lightbox:modal')"), false)
    await touch('.detail-image-well', 120, 1); await wait("location.pathname==='" + first + "'&&" + ready); await release(); await wait(loaded)
    await click('[aria-label="下一張圖片"]'); await wait("document.querySelector('.detail-image-controls > span').textContent==='2 / 3'&&document.querySelector('.detail-main-image.is-loaded')")
    assert.equal(await evaluate('location.pathname'), first)
    await inPage(() => document.querySelector('.detail-main-image').dispatchEvent(new Event('error'))); await wait("document.querySelector('.detail-image-error')")
    assert(await evaluate("!!document.querySelector('.detail-thumbnail-preview.is-loaded')")); await click('.detail-image-retry'); await wait(loaded)
    const geometry = await inPage(() => { const d = document.querySelector('.gallery-detail-dialog'), s = document.querySelector('.detail-shell'), r = s.getBoundingClientRect(); return { left: r.left, right: r.right, width: innerWidth, scroll: d.scrollLeft, transform: getComputedStyle(s).transform } })
    assert.equal(geometry.left, 0); assert.equal(geometry.right, geometry.width); assert.equal(geometry.scroll, 0); assert.equal(geometry.transform, 'none'); await close()
  })
  await check('long final content clears the floating X, follows viewport resize and remains readable in four themes', async () => {
    await viewport(390); await go(first); await click('.detail-expand'); await wait("document.querySelector('.detail-expand').getAttribute('aria-expanded')==='true'")
    for (const theme of ['editorial', 'pastel-lavender', 'pastel-blush', 'pastel-mint']) {
      await inPage(t => document.documentElement.dataset.theme = t, theme)
      await inPage(() => { const d = document.querySelector('.gallery-detail-dialog'); d.scrollTop = d.scrollHeight }); await pause(50)
      const r = await rect('.detail-mobile-close'), copy = await rect('.detail-copy-button')
      assert(copy.y + copy.height + 8 < r.y, JSON.stringify({ copy, close: r }))
      assert.equal(await evaluate("getComputedStyle(document.querySelector('.detail-mobile-close')).position"), 'fixed')
      assert.notEqual(await evaluate("getComputedStyle(document.querySelector('.detail-mobile-close')).color"), 'rgba(0, 0, 0, 0)')
    }
    await viewport(390, 680); await pause(60); let r = await rect('.detail-mobile-close'); assert(r.y + r.height <= 680 && r.y > 500)
    await viewport(390); await inPage(() => { document.documentElement.dataset.theme = 'editorial'; const d = document.querySelector('.gallery-detail-dialog'); d.scrollTop = d.scrollHeight }); await shot('03-mobile-bottom-content'); await close()
  })
  await check('keyboard focus, nested lightbox Escape, outer Escape, reduced motion and mobile menu stay usable', async () => {
    await command('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await go(first); assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), '關閉詳情')
    assert(await evaluate("getComputedStyle(document.querySelector('.detail-mobile-close')).transitionDuration.split(',').every(value=>parseFloat(value)<=.00001)"))
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', modifiers: 8, windowsVirtualKeyCode: 9 })
    assert(await evaluate("!!document.activeElement.closest('.gallery-detail-dialog')"))
    await click('.detail-image-open'); await wait("document.querySelector('.gallery-lightbox:modal')")
    const escape = async () => { await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }); await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 }) }
    await escape(); await wait("!document.querySelector('.gallery-lightbox:modal')"); assert.equal(await evaluate('location.pathname'), first)
    await escape(); await wait(home)
    await go(first)
    await command('Page.bringToFront')
    await inPage(() => document.querySelector('.detail-mobile-close').focus({ preventScroll: true }))
    assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), '關閉詳情')
    await command('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', text: '\r', windowsVirtualKeyCode: 13 })
    await command('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }); await wait(home)
    await auth(true); await wait("document.querySelector('.mobile-more-trigger')"); await click('.mobile-more-trigger'); await wait("document.querySelector('.mobile-more-dialog:modal')"); await escape(); await wait("!document.querySelector('.mobile-more-dialog:modal')")
    await auth(false); await command('Emulation.setEmulatedMedia', { features: [] })
  })
  await check('private direct Detail and lightbox clear immediately on logout; anonymous private access stays unavailable', async () => {
    await go('/', home); await auth(true)
    // SPA navigation preserves the legitimate synthetic Auth session.
    await inPage(p => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, privatePath); await wait(loaded)
    await click('.detail-image-open'); await wait("document.querySelector('.gallery-lightbox:modal .detail-main-image.is-loaded')")
    await auth(false); await wait("!document.querySelector('.detail-prompt-text')&&!document.querySelector('.detail-main-image')&&!document.querySelector('.gallery-lightbox:modal')")
    assert.equal(await evaluate("!!document.querySelector('.detail-copy-button')"), false); await close()
    await go(privatePath, "document.querySelector('[role=alert]')"); assert.equal(await evaluate("!!document.querySelector('.detail-main-image')||!!document.querySelector('.detail-copy-button')"), false); await close()
  })
  await check('unavailable and missing-image direct URLs retain loading/error feedback and a safe close', async () => {
    await go('/prompts/20000000-0000-4000-8000-999999999999', "document.querySelector('[role=alert]')")
    assert.equal(await evaluate("!!document.querySelector('.detail-main-image')"), false); await close()
    await go('/prompts/20000000-0000-4000-8000-000000000004', ready)
    assert.equal(await evaluate("document.querySelector('.detail-image-empty').textContent"), '尚無參考圖片'); await close()
  })
  await check('desktop Gallery dialog, top Close and mouse handle remain; direct desktop uses the approved standalone page', async () => {
    await command('Emulation.setTouchEmulationEnabled', { enabled: false }); await viewport(1280)
    await go('/', home); await click('.gallery-card-link'); await wait(loaded)
    assert.equal(await evaluate("getComputedStyle(document.querySelector('.detail-layout')).display"), 'grid')
    assert.equal(await evaluate("!!document.querySelector('.detail-dismiss-region')&&!!document.querySelector('.detail-return')&&!document.querySelector('.detail-mobile-close')"), true)
    const r = await rect('.detail-dismiss-region'), x = r.x + r.width / 2, y = r.y + r.height / 2
    await command('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    for (let i = 1; i <= 5; i++) await command('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y: y + i * 28, buttons: 1, button: 'left' })
    await command('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y: y + 140, button: 'left', clickCount: 1 }); await wait(home)
    await go(first); assert.equal(await evaluate("!!document.querySelector('.gallery-detail-dialog')||!!document.querySelector('.detail-mobile-close')"), false)
    assert.equal(await evaluate("document.querySelector('.detail-return').textContent"), '返回靈感庫'); assert(await evaluate("!!document.querySelector('.site-header')"))
  })
  await check('crossing the mobile breakpoint swaps only the direct presentation and restores body scrolling', async () => {
    await viewport(390); await wait(loaded + "&&document.querySelector('.detail-mobile-close')")
    assert.equal(await evaluate("document.body.style.overflow"), 'hidden')
    assert.equal(await evaluate("!!document.querySelector('.detail-browse')||!!document.querySelector('.detail-dismiss-region')"), false)
    await viewport(1280); await wait(loaded + "&&!document.querySelector('.gallery-detail-dialog')")
    assert.equal(await evaluate("document.body.style.overflow"), '')
    assert.equal(await evaluate('location.pathname'), first)
  })
  assert.deepEqual(errors, [])
  await writeFile(join(out, 'mobile-detail-results.json'), JSON.stringify({ pass: results.length, results, errors, widths: [320, 390, 427, 1280], backend: 'synthetic loopback only' }, null, 2))
} finally { clearTimeout(timer); socket?.close(); browser.kill() }
