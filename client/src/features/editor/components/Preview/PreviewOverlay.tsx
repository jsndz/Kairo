import { memo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { RotateCw } from 'lucide-react'
import type { Clip } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import { usePlaybackFrame, type Playback } from '../../state/playback.ts'

const SNAP_ANGLES = [-360, -315, -270, -225, -180, -135, -90, -45, 0, 45, 90, 135, 180, 225, 270, 315, 360]

export const PreviewOverlay = memo(function PreviewOverlay({
  clips,
  player,
  compositionWidth,
  compositionHeight,
}: {
  clips: Clip[]
  player: Playback
  compositionWidth: number
  compositionHeight: number
}) {
  const currentFrame = usePlaybackFrame(player)
  const selected = useEditor(state => state.selected)
  const select = useEditor(state => state.select)
  const dispatch = useEditor(state => state.dispatch)
  const tracks = useEditor(state => state.project.tracks)
  const assets = useEditor(state => state.project.assets)
  const live = useEditor(state => state.liveTransform)
  const setLiveTransform = useEditor(state => state.setLiveTransform)

  const [editingTextId, setEditingTextId] = useState<string | null>(null)
  const [textDraft, setTextDraft] = useState('')
  const [snapGuide, setSnapGuide] = useState<{ x: boolean; y: boolean }>({ x: false, y: false })
  const [hudLabel, setHudLabel] = useState<{ text: string; snapped?: boolean } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const bboxRef = useRef<HTMLDivElement>(null)

  const visibleClips = clips.filter(c => {
    if (currentFrame < c.at || currentFrame >= c.at + c.length) return false
    const track = tracks.find(t => t.id === c.trackId)
    if (track?.kind === 'audio') return false
    if (c.kind === 'text' || c.kind === 'subtitle') return true
    const a = assets[c.mediaId]
    return Boolean(a && (a.kind === 'video' || a.kind === 'image'))
  })

  const activeClip = visibleClips.find(c => c.id === selected) ?? null

  function commitStyle(clip: Clip, patch: Partial<Clip>) {
    return dispatch({
      type: 'clip-style',
      clipId: clip.id,
      fadeIn: clip.fadeIn ?? 0,
      fadeOut: clip.fadeOut ?? 0,
      opacity: patch.opacity ?? clip.opacity,
      scale: patch.scale ?? clip.scale ?? 1,
      x: patch.x ?? clip.x ?? 0,
      y: patch.y ?? clip.y ?? 0,
      speed: clip.speed ?? 1,
      rotation: patch.rotation ?? clip.rotation ?? 0,
      crop: clip.crop,
      fitMode: clip.fitMode,
      color: clip.color,
      text: patch.text ?? clip.text,
      keyframes: clip.keyframes,
      transitionIn: clip.transitionIn,
      transitionOut: clip.transitionOut,
    })
  }

  function startMoveDrag(clip: Clip, event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || editingTextId === clip.id) return
    event.stopPropagation()
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect || rect.width === 0) return

    const scaleToCanvas = compositionWidth / rect.width
    const startX = event.clientX
    const startY = event.clientY
    const origX = clip.x ?? 0
    const origY = clip.y ?? 0
    const origScale = clip.scale && clip.scale > 0 ? clip.scale : 1
    const origRot = clip.rotation ?? 0
    let finalX = origX
    let finalY = origY

    const onMove = (e: PointerEvent) => {
      let nextX = Math.round(origX + (e.clientX - startX) * scaleToCanvas)
      let nextY = Math.round(origY + (e.clientY - startY) * scaleToCanvas)
      const snapX = Math.abs(nextX) < 12
      const snapY = Math.abs(nextY) < 12
      if (snapX) nextX = 0
      if (snapY) nextY = 0
      finalX = nextX
      finalY = nextY
      setSnapGuide({ x: snapX, y: snapY })
      setHudLabel({ text: `X: ${nextX}  Y: ${nextY}`, snapped: snapX || snapY })
      setLiveTransform({ clipId: clip.id, x: nextX, y: nextY, scale: origScale, rotation: origRot })
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setSnapGuide({ x: false, y: false })
      setHudLabel(null)
      if (finalX !== origX || finalY !== origY) {
        void commitStyle(clip, { x: finalX, y: finalY }).finally(() => setLiveTransform(null))
      } else {
        setLiveTransform(null)
      }
    }

    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function startScaleDrag(clip: Clip, event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation()
    const bbox = bboxRef.current?.getBoundingClientRect()
    if (!bbox) return
    const cx = bbox.left + bbox.width / 2
    const cy = bbox.top + bbox.height / 2
    const startDist = Math.max(12, Math.hypot(event.clientX - cx, event.clientY - cy))

    const origScale = clip.scale && clip.scale > 0 ? clip.scale : 1
    const origX = clip.x ?? 0
    const origY = clip.y ?? 0
    const origRot = clip.rotation ?? 0
    let finalScale = origScale

    const onMove = (e: PointerEvent) => {
      const curDist = Math.max(8, Math.hypot(e.clientX - cx, e.clientY - cy))
      finalScale = Math.max(0.1, Math.min(4, Number((origScale * (curDist / startDist)).toFixed(2))))
      setHudLabel({ text: `${Math.round(finalScale * 100)}%` })
      setLiveTransform({ clipId: clip.id, x: origX, y: origY, scale: finalScale, rotation: origRot })
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setHudLabel(null)
      if (finalScale !== origScale) {
        void commitStyle(clip, { scale: finalScale }).finally(() => setLiveTransform(null))
      } else {
        setLiveTransform(null)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  function startRotateDrag(clip: Clip, event: ReactPointerEvent<HTMLButtonElement>) {
    event.stopPropagation()
    const bbox = bboxRef.current?.getBoundingClientRect()
    if (!bbox) return
    const cx = bbox.left + bbox.width / 2
    const cy = bbox.top + bbox.height / 2

    const origRot = clip.rotation ?? 0
    const origX = clip.x ?? 0
    const origY = clip.y ?? 0
    const origScale = clip.scale && clip.scale > 0 ? clip.scale : 1

    let prevAngle = Math.atan2(event.clientY - cy, event.clientX - cx)
    let accumDeg = origRot
    let finalRot = origRot

    const onMove = (e: PointerEvent) => {
      const curAngle = Math.atan2(e.clientY - cy, e.clientX - cx)
      let deltaRad = curAngle - prevAngle
      if (deltaRad > Math.PI) deltaRad -= Math.PI * 2
      if (deltaRad < -Math.PI) deltaRad += Math.PI * 2
      prevAngle = curAngle

      accumDeg += (deltaRad * 180) / Math.PI
      let nextRot = Math.max(-360, Math.min(360, Math.round(accumDeg)))
      let snapped = false

      if (e.shiftKey) {
        nextRot = Math.round(nextRot / 15) * 15
        snapped = true
      } else {
        for (const target of SNAP_ANGLES) {
          if (Math.abs(nextRot - target) <= 3) {
            nextRot = target
            snapped = true
            break
          }
        }
      }

      finalRot = nextRot
      setHudLabel({ text: `${nextRot}°`, snapped })
      setLiveTransform({ clipId: clip.id, x: origX, y: origY, scale: origScale, rotation: nextRot })
    }

    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setHudLabel(null)
      if (finalRot !== origRot) {
        void commitStyle(clip, { rotation: finalRot }).finally(() => setLiveTransform(null))
      } else {
        setLiveTransform(null)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const shownX = activeClip && live?.clipId === activeClip.id ? live.x : (activeClip?.x ?? 0)
  const shownY = activeClip && live?.clipId === activeClip.id ? live.y : (activeClip?.y ?? 0)
  const shownScale =
    activeClip && live?.clipId === activeClip.id
      ? live.scale
      : activeClip?.scale && activeClip.scale > 0
        ? activeClip.scale
        : 1
  const shownRot = activeClip && live?.clipId === activeClip.id ? live.rotation : (activeClip?.rotation ?? 0)

  return (
    <div
      ref={containerRef}
      className="preview-overlay"
      onClick={() => {
        if (activeClip) {
          select(null)
        } else if (visibleClips.length) {
          const top = visibleClips[visibleClips.length - 1]
          select(top.id)
        }
      }}
    >
      {snapGuide.x && <div className="preview-guide-v" aria-hidden="true" />}
      {snapGuide.y && <div className="preview-guide-h" aria-hidden="true" />}

      {activeClip && (
        <div
          ref={bboxRef}
          className="preview-bbox"
          style={{
            left: `${50 + (shownX / compositionWidth) * 100}%`,
            top: `${(activeClip.kind === 'subtitle' ? 88 : 50) + (shownY / compositionHeight) * 100}%`,
            width: `${shownScale * (activeClip.kind === 'subtitle' ? 88 : activeClip.kind === 'text' ? 52 : 100)}%`,
            height: `${shownScale * (activeClip.kind === 'subtitle' ? 14 : activeClip.kind === 'text' ? 20 : 100)}%`,
            transform: `translate(-50%, -50%) rotate(${shownRot}deg)`,
          }}
          onPointerDown={e => startMoveDrag(activeClip, e)}
          onDoubleClick={e => {
            if (activeClip.kind === 'text' || activeClip.kind === 'subtitle') {
              e.stopPropagation()
              setEditingTextId(activeClip.id)
              setTextDraft(activeClip.text?.text ?? '')
              setLiveTransform({
                clipId: activeClip.id,
                x: activeClip.x ?? 0,
                y: activeClip.y ?? 0,
                scale: activeClip.scale && activeClip.scale > 0 ? activeClip.scale : 1,
                rotation: activeClip.rotation ?? 0,
              })
            }
          }}
        >
          <div className="preview-rotate-stem" aria-hidden="true" />
          <button
            type="button"
            className="preview-handle-rotate"
            title="Drag to rotate (Shift snaps 15°)"
            aria-label="Rotate clip"
            onPointerDown={e => startRotateDrag(activeClip, e)}
          >
            <RotateCw size={11} />
          </button>

          {(['nw', 'ne', 'sw', 'se'] as const).map(corner => (
            <button
              key={corner}
              type="button"
              className={`preview-handle-scale corner-${corner}`}
              title="Drag corner to scale"
              aria-label={`Scale clip ${corner}`}
              onPointerDown={e => startScaleDrag(activeClip, e)}
            />
          ))}

          {hudLabel && (
            <span className={`preview-hud-pill ${hudLabel.snapped ? 'snapped' : ''}`}>
              {hudLabel.text}
            </span>
          )}

          {live?.clipId === activeClip.id &&
            (activeClip.kind === 'text' || activeClip.kind === 'subtitle') &&
            editingTextId !== activeClip.id && (
              <div
                style={{
                  position: 'absolute',
                  inset: 0,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent:
                    activeClip.text?.align === 'left'
                      ? 'flex-start'
                      : activeClip.text?.align === 'right'
                        ? 'flex-end'
                        : 'center',
                  pointerEvents: 'none',
                }}
              >
                <span
                  style={{
                    color: activeClip.text?.color || '#ffffff',
                    backgroundColor:
                      activeClip.text?.bgColor ||
                      (activeClip.kind === 'subtitle' ? 'rgba(0,0,0,0.68)' : 'transparent'),
                    fontSize:
                      ((activeClip.text?.fontSize || (activeClip.kind === 'subtitle' ? 28 : 48)) *
                        (containerRef.current?.clientWidth || compositionWidth)) /
                      compositionWidth *
                      shownScale,
                    fontWeight: activeClip.text?.bold ? 700 : 500,
                    fontFamily: activeClip.text?.fontFamily || 'inherit',
                    padding: activeClip.kind === 'subtitle' || activeClip.text?.bgColor ? '4px 10px' : undefined,
                    borderRadius: 6,
                    textShadow: '0 2px 8px rgba(0,0,0,0.65)',
                    whiteSpace: 'pre-wrap',
                    textAlign: activeClip.text?.align || 'center',
                  }}
                >
                  {activeClip.text?.text || ''}
                </span>
              </div>
            )}

          {editingTextId === activeClip.id && (
            <textarea
              autoFocus
              className="preview-inline-text"
              value={textDraft}
              style={{
                color: activeClip.text?.color || '#ffffff',
                fontSize:
                  ((activeClip.text?.fontSize || (activeClip.kind === 'subtitle' ? 28 : 48)) *
                    (containerRef.current?.clientWidth || compositionWidth)) /
                  compositionWidth *
                  shownScale,
                fontWeight: activeClip.text?.bold ? 700 : 500,
                fontFamily: activeClip.text?.fontFamily || 'inherit',
                textAlign: activeClip.text?.align || 'center',
              }}
              onClick={e => e.stopPropagation()}
              onChange={e => setTextDraft(e.target.value)}
              onBlur={() => {
                setEditingTextId(null)
                void commitStyle(activeClip, { text: { ...activeClip.text, text: textDraft } }).finally(() =>
                  setLiveTransform(null),
                )
              }}
              onKeyDown={e => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  e.currentTarget.blur()
                } else if (e.key === 'Escape') {
                  setEditingTextId(null)
                  setLiveTransform(null)
                }
              }}
            />
          )}
        </div>
      )}
    </div>
  )
})
