import { useEffect, useRef, type RefObject } from 'react'
import type { PlayerRef } from '@remotion/player'
import { useEditor } from '../state/store.ts'
import { duration } from '../state/model.ts'

export function useKeyboardShortcuts(
  player: RefObject<PlayerRef | null>,
  enabled: boolean,
  showHelp: () => void,
) {
  const shuttleRef = useRef<{ dir: -1 | 0 | 1; speed: number; timer: number | null }>({
    dir: 0,
    speed: 1,
    timer: null,
  })

  useEffect(() => {
    if (!enabled) return

    function stopShuttle() {
      if (shuttleRef.current.timer !== null) {
        window.clearInterval(shuttleRef.current.timer)
        shuttleRef.current.timer = null
      }
      shuttleRef.current.dir = 0
      shuttleRef.current.speed = 1
    }

    function startReverseShuttle(speed: number) {
      stopShuttle()
      player.current?.pause()
      shuttleRef.current.dir = -1
      shuttleRef.current.speed = speed
      shuttleRef.current.timer = window.setInterval(() => {
        const cur = player.current?.getCurrentFrame() ?? 0
        player.current?.seekTo(Math.max(0, cur - speed))
        if (cur <= 0) stopShuttle()
      }, 33)
    }

    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (
        event.defaultPrevented ||
        (target instanceof HTMLElement && target.closest('input, textarea, select, [contenteditable]:not([contenteditable=false])'))
      ) {
        return
      }

      const editor = useEditor.getState()
      const mod = event.metaKey || event.ctrlKey
      const key = event.key.toLowerCase()

      if (mod && key === 'z') {
        event.preventDefault()
        if (event.shiftKey) {
          editor.redo()
        } else {
          editor.undo()
        }
      } else if (mod && key === 'c') {
        event.preventDefault()
        editor.copySelected()
      } else if (mod && key === 'v') {
        event.preventDefault()
        editor.pasteAt(player.current?.getCurrentFrame() ?? 0)
      } else if (mod && key === 'd') {
        event.preventDefault()
        editor.duplicateSelected()
      } else if (mod && event.shiftKey && key === 'a') {
        event.preventDefault()
        editor.detachAudio()
      } else if (!mod && !event.altKey) {
        if (event.key === ' ' && !(target instanceof HTMLElement && target.closest('button'))) {
          event.preventDefault()
          stopShuttle()
          if (editor.project.clips.length) {
            player.current?.toggle()
          }
        } else if (event.key === '?') {
          event.preventDefault()
          showHelp()
        } else if (key === 's' && !event.shiftKey) {
          editor.split(player.current?.getCurrentFrame() ?? 0)
        } else if (key === 'n') {
          editor.toggleSnap()
        } else if (key === 'm') {
          editor.addMarker(player.current?.getCurrentFrame() ?? 0)
        } else if (key === 'i') {
          editor.setRangeIn(player.current?.getCurrentFrame() ?? 0)
        } else if (key === 'o') {
          editor.setRangeOut(player.current?.getCurrentFrame() ?? 0)
        } else if (event.key === 'Escape') {
          if (editor.rangeIn !== null || editor.rangeOut !== null) {
            editor.clearRange()
          } else if (editor.selected || editor.selectedIds.length) {
            editor.select(null)
          }
        } else if (event.key === 'Home') {
          event.preventDefault()
          stopShuttle()
          player.current?.seekTo(0)
        } else if (event.key === 'End') {
          event.preventDefault()
          stopShuttle()
          player.current?.seekTo(Math.max(0, duration(editor.project.clips) - 1))
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
          event.preventDefault()
          stopShuttle()
          player.current?.pause()
          const step = event.shiftKey ? 10 : 1
          const cur = player.current?.getCurrentFrame() ?? 0
          const maxFrame = Math.max(0, duration(editor.project.clips) - 1)
          const next = event.key === 'ArrowLeft' ? Math.max(0, cur - step) : Math.min(maxFrame, cur + step)
          player.current?.seekTo(next)
        } else if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
          event.preventDefault()
          stopShuttle()
          const cur = player.current?.getCurrentFrame() ?? 0
          const edges = Array.from(
            new Set([0, ...editor.project.clips.flatMap(c => [c.at, c.at + c.length])]),
          ).sort((a, b) => a - b)
          const next =
            event.key === 'ArrowUp'
              ? [...edges].reverse().find(e => e < cur) ?? 0
              : edges.find(e => e > cur) ?? cur
          player.current?.seekTo(next)
        } else if (key === 'j') {
          event.preventDefault()
          const nextSpeed = shuttleRef.current.dir === -1 ? Math.min(4, shuttleRef.current.speed * 2) : 1
          startReverseShuttle(nextSpeed)
        } else if (key === 'k') {
          event.preventDefault()
          stopShuttle()
          player.current?.pause()
        } else if (key === 'l') {
          event.preventDefault()
          stopShuttle()
          if (editor.project.clips.length) {
            player.current?.play()
          }
        } else if (event.key === 'Delete' || event.key === 'Backspace') {
          event.preventDefault()
          if (event.shiftKey) {
            editor.rippleDelete()
          } else {
            editor.remove()
          }
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => {
      stopShuttle()
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [player, enabled, showHelp])
}
