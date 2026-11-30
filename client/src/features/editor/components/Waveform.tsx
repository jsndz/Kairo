import { memo, useEffect, useRef } from 'react'
import WaveSurfer from 'wavesurfer.js'

const peakCache = new Map<string, (Float32Array | number[])[]>()

export const Waveform = memo(function Waveform({
  src,
  offset,
  length,
  frames,
  volume = 1,
}: {
  src: string
  offset: number
  length: number
  frames: number
  volume?: number
}) {
  const container = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = container.current
    if (!element) return
    const cachedPeaks = peakCache.get(src)
    const waveform = WaveSurfer.create({
      container: element,
      height: 30,
      waveColor: getComputedStyle(element).getPropertyValue('--accent-breeze').trim(),
      cursorWidth: 0,
      interact: false,
      barWidth: 2,
      barGap: 1,
      normalize: true,
      sampleRate: 8000,
      peaks: cachedPeaks,
    })
    if (!cachedPeaks) {
      waveform.on('decode', () => {
        const exported = waveform.exportPeaks({ channels: 1, maxLength: 2000 })
        if (exported.length) peakCache.set(src, exported)
      })
    }
    void waveform.load(src, cachedPeaks).catch(() => {
      /* Playback remains available if decoding fails. */
    })
    return () => waveform.destroy()
  }, [src])

  return (
    <div className="waveform-window" aria-hidden="true">
      <div
        className="waveform-track"
        style={{
          width: `${(frames / length) * 100}%`,
          transform: `translateX(-${(offset / frames) * 100}%) scaleY(${Math.max(0.15, Math.min(1, volume))})`,
        }}
        ref={container}
      />
    </div>
  )
})
