import { cuts, earliestCut, formatTimecode, latestCut, mayaFrame, sampleTitle, timelinePosition } from '../config/sampleProject'
import type { ShowcasePlayback } from '../hooks/useShowcasePlayback'
import { SampleFrame, SamplePlayButton, SampleTimeline } from './SampleFilm'

export function CollaborationDemo({
  cut, playback, onChooseCut, onTrimCut,
}: {
  cut: number
  playback: ShowcasePlayback
  onChooseCut: (cut: number) => void
  onTrimCut: (cut: number) => void
}) {
  const { frame, seek } = playback

  return (
    <section className="landing-collaboration" aria-labelledby="collaboration-title">
      <div className="collaboration-intro">
        <p className="landing-section-label">Built for two</p>
        <h2 id="collaboration-title" className="landing-section-title" tabIndex={-1}>
          Same edit.<br />Two screens<span className="landing-title-accent">.</span>
        </h2>
        <p className="landing-section-copy">
          Move the cut and watch both timelines update. Each editor keeps their own playhead.
        </p>
        <div className="collaboration-options" role="group" aria-label="Choose when the second shot starts">
          {(['earlier', 'hold'] as const).map(option => (
            <button
              className="landing-button landing-button-outline collaboration-option"
              key={option}
              type="button"
              aria-pressed={cut === cuts[option].frame}
              onClick={() => onChooseCut(cuts[option].frame)}
            >
              {cuts[option].label}
              <span>{formatTimecode(cuts[option].frame)}</span>
            </button>
          ))}
        </div>
        <label className="collaboration-trim">
          <span>Trim first cut</span>
          <input
            type="range"
            min={earliestCut}
            max={latestCut}
            step={1}
            value={cut}
            aria-valuetext={formatTimecode(cut)}
            onChange={event => onTrimCut(event.currentTarget.valueAsNumber)}
          />
        </label>
      </div>

      <div className="collaboration-board">
        <div className="collaboration-board-toolbar">
          <span>{sampleTitle}</span>
          <span className="collaboration-timecode" aria-hidden="true">{formatTimecode(frame)}</span>
          <SamplePlayButton {...playback} />
        </div>
        <SampleFrame cut={cut} frame={frame} />
        <div className="collaboration-lanes">
          <div className="collaboration-lane">
            <span className="collaboration-editor"><i className="sample-editor-dot" aria-hidden="true" /> Your view</span>
            <SampleTimeline label="Your playhead" cut={cut} frame={frame} seek={seek} />
          </div>
          <div className="collaboration-lane">
            <span className="collaboration-editor"><i className="sample-editor-dot sample-editor-dot-peer" aria-hidden="true" /> Maya’s view</span>
            <SampleTimeline label="Maya’s playhead" cut={cut} frame={mayaFrame} peer />
          </div>
          <div className="collaboration-sync-track" aria-hidden="true">
            <span className="collaboration-sync-guide" style={{ left: timelinePosition(cut) }} />
          </div>
        </div>
        <div className="collaboration-board-status">
          <button className="collaboration-jump" type="button" onClick={() => seek(mayaFrame)}>Jump to Maya</button>
          <span role="status" aria-atomic="true">Shared cut at {formatTimecode(cut)}</span>
        </div>
      </div>
    </section>
  )
}
