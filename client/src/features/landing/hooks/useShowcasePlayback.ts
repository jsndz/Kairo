import { useRef, useState } from 'react'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { fps, lastFrame } from '../config/sampleProject'

export function useShowcasePlayback() {
  const [frame, setFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const playback = useRef<gsap.core.Tween | null>(null)

  useGSAP(() => {
    const clock = { frame: 0 }
    const tween = gsap.to(clock, {
      frame: lastFrame,
      duration: lastFrame / fps,
      ease: 'none',
      snap: { frame: 1 },
      repeat: -1,
      paused: true,
      onUpdate: () => setFrame(clock.frame),
    })
    playback.current = tween

    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (!motion.matches) {
      tween.play()
      setPlaying(true)
    }

    const pauseForReducedMotion = () => {
      if (!motion.matches) return
      tween.pause()
      setPlaying(false)
    }
    motion.addEventListener('change', pauseForReducedMotion)

    return () => {
      motion.removeEventListener('change', pauseForReducedMotion)
      playback.current = null
    }
  })

  function toggle() {
    const tween = playback.current
    if (!tween) return

    if (tween.paused()) {
      if (tween.progress() === 1) tween.progress(0, true)
      tween.play()
      setPlaying(true)
    } else {
      tween.pause()
      setPlaying(false)
    }
  }

  function seek(nextFrame: number) {
    playback.current?.progress(nextFrame / lastFrame, true)
    setFrame(nextFrame)
  }

  return { frame, playing, toggle, seek }
}

export type ShowcasePlayback = ReturnType<typeof useShowcasePlayback>
