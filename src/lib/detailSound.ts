export const DETAIL_SOUND_KEY = 'ipv.detail-sound.v1'
let preference: boolean | undefined
let context: AudioContext | undefined
let voice: { oscillator: OscillatorNode; gain: GainNode } | undefined
let generation = 0

export function detailSoundEnabled(): boolean {
  if (preference === undefined) {
    try { preference = localStorage.getItem(DETAIL_SOUND_KEY) !== 'off' } catch { preference = true }
  }
  return preference
}
function stopVoice() {
  if (!voice || !context) return
  const previous = voice
  voice = undefined
  try {
    previous.gain.gain.cancelScheduledValues(context.currentTime)
    previous.gain.gain.setValueAtTime(previous.gain.gain.value, context.currentTime)
    previous.gain.gain.linearRampToValueAtTime(0, context.currentTime + .005)
    previous.oscillator.stop(context.currentTime + .005)
  } catch { /* A completed voice needs no further work. */ }
}
export function setDetailSoundEnabled(enabled: boolean) {
  preference = enabled
  try { localStorage.setItem(DETAIL_SOUND_KEY, enabled ? 'on' : 'off') } catch { /* Keep the preference for this session. */ }
  if (!enabled) { generation++; stopVoice() }
}
// Called from an explicit Gallery open, or an actual modal close transition.
// No context is created by passive rendering, a direct URL, or a refresh.
export function playDetailSound(kind: 'open' | 'close'): void {
  const request = ++generation, requestedAt = performance.now()
  stopVoice()
  if (!detailSoundEnabled()) return
  try {
    const Audio = globalThis.AudioContext ?? (globalThis as typeof globalThis & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
    if (!Audio) return
    if (!context || context.state === 'closed') context = new Audio()
    const audio = context
    const play = () => {
      if (request !== generation || performance.now() - requestedAt > 250 || !detailSoundEnabled() || audio.state !== 'running') return
      try {
        const oscillator = audio.createOscillator(), gain = audio.createGain()
        const current = { oscillator, gain }, start = audio.currentTime + .008
        voice = current
        oscillator.type = 'sine'
        oscillator.frequency.setValueAtTime(kind === 'open' ? 520 : 460, start)
        oscillator.frequency.exponentialRampToValueAtTime(kind === 'open' ? 660 : 340, start + .075)
        gain.gain.setValueAtTime(0, start)
        gain.gain.linearRampToValueAtTime(.028, start + .008)
        gain.gain.exponentialRampToValueAtTime(.0001, start + .085)
        oscillator.connect(gain); gain.connect(audio.destination)
        oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); if (voice === current) voice = undefined }
        oscillator.start(start); oscillator.stop(start + .09)
      } catch { stopVoice() }
    }
    if (audio.state === 'running') play()
    else void audio.resume().then(play, () => { /* Browser/device refusal never affects navigation. */ })
  } catch { /* Audio may be unavailable or blocked. Navigation stays silent. */ }
}
