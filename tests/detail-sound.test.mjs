import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

function setup({ stored = null, blocked = false, audio = true, suspended = false, reject = false, pending = false, throws = false } = {}) {
  const events = [], writes = [], resumes = []
  let contexts = 0, now = 0
  const param = () => ({ value: 0, setValueAtTime(value) { this.value = value }, linearRampToValueAtTime() {}, exponentialRampToValueAtTime(value) { this.end = value }, cancelScheduledValues() {} })
  class Audio {
    currentTime = 0
    state = suspended ? 'suspended' : 'running'
    destination = {}
    constructor() { contexts++; if (throws) throw Error('device unavailable') }
    createGain() { return { gain: param(), connect() {}, disconnect() {} } }
    createOscillator() {
      const event = { frequency: param(), connect() {}, disconnect() {}, start(time) { this.startTime = time }, stop(time) { this.stopTime = time } }
      events.push(event); return event
    }
    resume() {
      if (reject) return Promise.reject(Error('blocked by browser'))
      if (pending) return new Promise(resolve => resumes.push(() => { this.state = 'running'; resolve() }))
      this.state = 'running'; return Promise.resolve()
    }
  }
  const exports = {}
  const code = ts.transpileModule(readFileSync(new URL('../src/lib/detailSound.ts', import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  vm.runInNewContext(code, { exports, performance: { now: () => now }, AudioContext: audio ? Audio : undefined, localStorage: {
    getItem(key) { assert.equal(key, 'ipv.detail-sound.v1'); if (blocked) throw Error('storage blocked'); return stored },
    setItem(key, value) { assert.equal(key, 'ipv.detail-sound.v1'); if (blocked) throw Error('storage blocked'); writes.push(value) },
  } })
  return { sound: exports, events, writes, resumes, contexts: () => contexts, advance: ms => { now += ms } }
}

test('Detail sound defaults on but creates no audio context on import or preference reads', () => {
  const s = setup(); assert.equal(s.sound.detailSoundEnabled(), true); assert.equal(s.contexts(), 0)
  assert.equal(setup({ stored: 'off' }).sound.detailSoundEnabled(), false)
  assert.equal(setup({ stored: 'corrupt' }).sound.detailSoundEnabled(), true)
})
test('Detail sound remembers mute even when persistence is blocked and never starts muted audio', () => {
  for (const blocked of [false, true]) {
    const s = setup({ blocked }); s.sound.setDetailSoundEnabled(false); s.sound.playDetailSound('open')
    assert.equal(s.sound.detailSoundEnabled(), false); assert.equal(s.contexts(), 0)
    s.sound.setDetailSoundEnabled(true); assert.equal(s.sound.detailSoundEnabled(), true)
    if (!blocked) assert.deepEqual(s.writes, ['off', 'on'])
  }
})
test('complementary short tones reuse one context and cancel the earlier voice before the next starts', () => {
  const s = setup(); s.sound.playDetailSound('open'); s.sound.playDetailSound('close')
  assert.equal(s.contexts(), 1); assert.equal(s.events.length, 2)
  assert.equal(s.events[0].frequency.value, 520); assert.equal(s.events[0].frequency.end, 660)
  assert.equal(s.events[1].frequency.value, 460); assert.equal(s.events[1].frequency.end, 340)
  assert.ok(s.events[0].stopTime < s.events[1].startTime)
  assert.ok(s.events[1].stopTime - s.events[1].startTime <= .1)
  s.sound.setDetailSoundEnabled(false); assert.ok(s.events[1].stopTime < s.events[1].startTime)
})
test('rapid pending resumes and muting discard stale sounds instead of overlapping or replaying them', async () => {
  const s = setup({ suspended: true, pending: true }); s.sound.playDetailSound('open'); s.sound.playDetailSound('close')
  s.resumes.forEach(resolve => resolve()); await Promise.resolve(); await Promise.resolve()
  assert.equal(s.events.length, 1); assert.equal(s.events[0].frequency.value, 460)
  const late = setup({ suspended: true, pending: true }); late.sound.playDetailSound('open'); late.advance(500)
  late.resumes[0](); await Promise.resolve(); await Promise.resolve(); assert.equal(late.events.length, 0)
  const muted = setup({ suspended: true, pending: true }); muted.sound.playDetailSound('open'); muted.sound.setDetailSoundEnabled(false)
  muted.resumes[0](); await Promise.resolve(); await Promise.resolve(); assert.equal(muted.events.length, 0)
})
test('missing Web Audio, device failure and rejected browser resume stay silent without throwing', async () => {
  for (const options of [{ audio: false }, { throws: true }, { suspended: true, reject: true }]) {
    const s = setup(options); assert.doesNotThrow(() => s.sound.playDetailSound('open'))
    await Promise.resolve(); await Promise.resolve(); assert.equal(s.events.length, 0)
  }
})
