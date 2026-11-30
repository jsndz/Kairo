import { formatTimecode, lastFrame, sampleTitle } from '../config/sampleProject'
import type { ShowcasePlayback } from '../hooks/useShowcasePlayback'
import { SampleFrame, SamplePlayButton, SampleTimeline } from './SampleFilm'

export function EditorShowcase({
  cut, playback, onViewCollaboration,
}: {
  cut: number
  playback: ShowcasePlayback
  onViewCollaboration: () => void
}) {
  const { frame, seek } = playback

  return (
    <figure className="landing-showcase">
      <figcaption className="landing-showcase-caption">
        <span>Editor preview</span>
        <button className="landing-showcase-jump" type="button" onClick={onViewCollaboration}>
          Try a cut
        </button>
      </figcaption>
      <div className="showcase-editor">
        <div className="showcase-workspace">
          <SampleFrame cut={cut} frame={frame} primary />
          <div className="showcase-project">
            <div className="showcase-project-heading">
              <span>Sample project</span>
              <strong>{sampleTitle}</strong>
            </div>
            <div className="showcase-transport">
              <SamplePlayButton {...playback} />
              <span aria-hidden="true">{formatTimecode(frame)} / {formatTimecode(lastFrame)}</span>
            </div>
            <div className="showcase-editors" aria-label="Sample editors">
              <span><i className="sample-editor-dot" aria-hidden="true" /> You</span>
              <span><i className="sample-editor-dot sample-editor-dot-peer" aria-hidden="true" /> Maya</span>
            </div>
          </div>
        </div>
        <SampleTimeline label="Sample timeline playhead" cut={cut} frame={frame} seek={seek} showPeer />
      </div>
    </figure>
  )
}
