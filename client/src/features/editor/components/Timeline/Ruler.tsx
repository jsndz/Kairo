import { timecode, type Marker } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import type { Playback } from '../../state/playback.ts'
import { useRulerScrub } from '../../hooks/useRulerScrub.ts'
import { RulerTicks } from './RulerTicks.tsx'

const EMPTY_MARKERS: Marker[] = []

export function Ruler({
  player,
  scale,
  frames,
  ticks,
}: {
  player: Playback
  scale: number
  frames: number
  ticks: number[]
}) {
  const { frame, seek, handlePointerDown, handlePointerMove } = useRulerScrub({
    player,
    scale,
    frames,
  })
  const rangeIn = useEditor(state => state.rangeIn)
  const rangeOut = useEditor(state => state.rangeOut)
  const markers = useEditor(state => state.project.markers ?? EMPTY_MARKERS)
  const deleteMarker = useEditor(state => state.deleteMarker)
  const hasRange = rangeIn !== null && rangeOut !== null && rangeOut > rangeIn
  const maxFrame = Math.max(0, frames - 1)

  return (
    <div className="ruler">
      <RulerTicks ticks={ticks} scale={scale} />
      {markers.map(marker => (
        <button
          key={marker.id}
          type="button"
          title={`${marker.label} (${timecode(marker.frame)}) · Right-click to delete`}
          onClick={() => seek(marker.frame)}
          onContextMenu={e => {
            e.preventDefault()
            deleteMarker(marker.id)
          }}
          style={{
            position: 'absolute',
            top: 0,
            left: marker.frame * scale - 5,
            width: 10,
            height: 12,
            backgroundColor: marker.color || '#38bdf8',
            clipPath: 'polygon(0 0, 100% 0, 50% 100%)',
            border: 'none',
            padding: 0,
            cursor: 'pointer',
            zIndex: 25,
          }}
        />
      ))}
      {hasRange && (
        <div
          className="ruler-range"
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: rangeIn * scale,
            width: Math.max(2, (rangeOut - rangeIn) * scale),
            backgroundColor: 'rgba(56, 189, 248, 0.22)',
            borderLeft: '2px solid #38bdf8',
            borderRight: '2px solid #38bdf8',
            pointerEvents: 'none',
          }}
          title={`Range: ${timecode(rangeIn)} – ${timecode(rangeOut)}`}
        />
      )}
      <input
        type="range"
        aria-label="Timeline playhead"
        aria-valuetext={timecode(frame)}
        min={0}
        max={maxFrame}
        step={1}
        value={Math.min(frame, maxFrame)}
        onChange={event => seek(+event.target.value)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
      />
    </div>
  )
}
