import { Volume2, VolumeX } from 'lucide-react'
import { useState } from 'react'
import { detailSoundEnabled, setDetailSoundEnabled } from '../lib/detailSound'

export function DetailSoundToggle() {
  const [enabled, setEnabled] = useState(detailSoundEnabled)
  return <button type="button" className="detail-sound" aria-label="詳情音效" aria-pressed={enabled} title={enabled ? '關閉音效' : '開啟音效'} onClick={() => {
    setDetailSoundEnabled(!enabled); setEnabled(!enabled)
  }}>{enabled ? <Volume2 size={18} aria-hidden="true" /> : <VolumeX size={18} aria-hidden="true" />}<span>音效</span></button>
}
