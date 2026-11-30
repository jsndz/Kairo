import type { CSSProperties } from 'react'
import { Pause, Play, RotateCcw } from 'lucide-react'
import {
  finalCut, formatTimecode, getShotIndex, lastFrame, mayaFrame, shots, timelinePosition,
} from '../config/sampleProject'
import type { ShowcasePlayback } from '../hooks/useShowcasePlayback'

export function SampleFrame({ cut, frame, primary = false }: { cut: number; frame: number; primary?: boolean }) {
  const shotIndex = getShotIndex(frame, cut)
  const boundaries = [0, cut, finalCut, lastFrame]
  const shotProgress = (frame - boundaries[shotIndex]) / (boundaries[shotIndex + 1] - boundaries[shotIndex])
  const style = { '--shot-scale': 1 + 0.055 * shotProgress } as CSSProperties

  return (
    <div className="sample-frame" data-shot={shots[shotIndex].id} style={style}>
      {shots.map((shot, index) => (
        <img
          key={shot.id}
          className="sample-image"
          src={shot.image}
          alt={shot.description}
          width="1200"
          height="675"
          hidden={index !== shotIndex}
          fetchPriority={primary && index === 0 ? 'high' : undefined}
        />
      ))}
    </div>
  )
}

export function SamplePlayButton({ frame, playing, toggle }: ShowcasePlayback) {
  const finished = frame === lastFrame
  const Icon = playing ? Pause : finished ? RotateCcw : Play

  return (
    <button className="sample-play-button" type="button" onClick={toggle}>
      <Icon size={14} aria-hidden="true" />
      {playing ? 'Pause film' : finished ? 'Replay film' : 'Play film'}
    </button>
  )
}

export function SampleTimeline({
  cut, frame, seek, label, showPeer = false, peer = false,
}: {
  cut: number
  frame: number
  seek?: (frame: number) => void
  label: string
  showPeer?: boolean
  peer?: boolean
}) {
  const shotIndex = getShotIndex(frame, cut)
  const playheadLabel = `${formatTimecode(frame)}, ${shots[shotIndex].title}`
  const style = {
    '--first-shot': timelinePosition(cut),
    '--second-shot': timelinePosition(finalCut - cut),
    '--cut-position': timelinePosition(cut),
  } as CSSProperties

  return (
    <div className="sample-timeline" style={style}>
      <div className="sample-ruler" aria-hidden="true">
        <span>00:00</span><span>00:02</span><span>00:04</span><span>00:06</span><span>00:08</span>
      </div>
      <div className="sample-clips" aria-hidden="true">
        {shots.map((shot, index) => (
          <div className="sample-clip" key={shot.id} data-active={shotIndex === index}>
            <img src={shot.image} alt="" width="1200" height="675" />
            <span>{shot.title}</span>
          </div>
        ))}
      </div>
      <span className="sample-edit-marker" aria-hidden="true" />
      {showPeer && <span className="sample-playhead sample-playhead-peer" style={{ left: timelinePosition(mayaFrame) }} aria-hidden="true" />}
      <span className={`sample-playhead${peer ? ' sample-playhead-peer' : ''}`} style={{ left: timelinePosition(frame) }} aria-hidden="true" />
      {seek && (
        <input
          className="showcase-scrubber"
          type="range"
          min={0}
          max={lastFrame}
          step={1}
          value={frame}
          aria-label={label}
          aria-valuetext={playheadLabel}
          onChange={event => seek(event.currentTarget.valueAsNumber)}
        />
      )}
      {!seek && <span className="sr-only">{label}: {playheadLabel}</span>}
    </div>
  )
}
