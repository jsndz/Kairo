import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'
import type { Clip } from '../state/model.ts'
import { useEditor } from '../state/store.ts'
import { calculateKeyboardTrimDelta, calculateTrimPreview, type TrimEdge } from '../domain/timeline/trim.ts'
import { collectSnapPoints, findSnapFrame } from '../domain/timeline/snap.ts'
import { edgeTrim } from '../state/operations.ts'

export function useTrimHandle({
  clip,
  assetFrames,
  edge,
  scale,
  onPreview,
  onCommit,
}: {
  clip: Clip
  assetFrames: number
  edge: TrimEdge
  scale: number
  onPreview: (clip: Clip | null) => void
  onCommit: (trimUpdate: { at: number; offset: number; length: number }) => void
}) {
  const origin = useRef<number | null>(null)
  const request = useRef<number | null>(null)

  function snapTrimDelta(rawDelta: number) {
    const { snapEnabled, project, setSnapGuideFrame } = useEditor.getState()
    if (!snapEnabled) {
      setSnapGuideFrame(null)
      return rawDelta
    }
    const snapPoints = collectSnapPoints(project.clips, new Set([clip.id]))
    const threshold = Math.max(1, Math.round(8 / scale))
    const rawPreview = edgeTrim(clip, assetFrames, edge, rawDelta)
    if (edge === 'left') {
      const { frame, guideFrame } = findSnapFrame(rawPreview.at, 0, snapPoints, threshold)
      setSnapGuideFrame(guideFrame)
      return rawDelta + (frame - rawPreview.at)
    }
    const rightEnd = rawPreview.at + rawPreview.length
    const { frame, guideFrame } = findSnapFrame(rightEnd, 0, snapPoints, threshold)
    setSnapGuideFrame(guideFrame)
    return rawDelta + (frame - rightEnd)
  }

  function cancelPreview() {
    if (request.current !== null) cancelAnimationFrame(request.current)
    request.current = null
    origin.current = null
    useEditor.getState().setSnapGuideFrame(null)
    onPreview(null)
  }

  useEffect(() => {
    return () => {
      if (request.current !== null) cancelAnimationFrame(request.current)
    }
  }, [])

  function handlePointerDown(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0) return
    const { owners, myClientId, claimClips } = useEditor.getState()
    if (!owners[clip.id] && myClientId) {
      void claimClips([clip.id])
    }
    origin.current = event.clientX
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function handlePointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (origin.current === null) return
    if (request.current !== null) cancelAnimationFrame(request.current)
    const rawDelta = Math.round((event.clientX - origin.current) / scale)
    request.current = requestAnimationFrame(() => {
      request.current = null
      const delta = snapTrimDelta(rawDelta)
      onPreview(calculateTrimPreview(clip, assetFrames, edge, delta))
    })
  }

  function handlePointerUp(event: PointerEvent<HTMLButtonElement>) {
    if (origin.current !== null) {
      const rawDelta = Math.round((event.clientX - origin.current) / scale)
      const delta = snapTrimDelta(rawDelta)
      onCommit(edgeTrim(clip, assetFrames, edge, delta))
    }
    cancelPreview()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const delta = calculateKeyboardTrimDelta(event.key, event.shiftKey)
    onCommit(edgeTrim(clip, assetFrames, edge, delta))
  }

  return {
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onLostPointerCapture: cancelPreview,
    onKeyDown: handleKeyDown,
  }
}
