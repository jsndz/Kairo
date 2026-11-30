import { useRef, useState } from 'react'
import { CollaborationDemo } from './components/CollaborationDemo'
import { EditorShowcase } from './components/EditorShowcase'
import { Navbar } from './components/Navbar'
import { StartEditing } from './components/StartEditing'
import { projectsHref, repositoryUrl } from './config/navigation'
import { comparisonFrame, cuts } from './config/sampleProject'
import { useLandingMotion } from './hooks/useLandingMotion'
import { useShowcasePlayback } from './hooks/useShowcasePlayback'
import './landing.css'
import './landing-story.css'
import './landing-film.css'

export default function LandingPage() {
  const page = useRef<HTMLDivElement>(null)
  const [cut, setCut] = useState(cuts.hold.frame)
  const playback = useShowcasePlayback()
  useLandingMotion(page)

  function chooseCut(nextCut: number) {
    setCut(nextCut)
    playback.seek(comparisonFrame)
  }

  function showCollaboration() {
    const heading = page.current?.querySelector<HTMLHeadingElement>('#collaboration-title')
    if (!heading) return

    playback.seek(comparisonFrame)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    heading.focus({ preventScroll: true })
    heading.closest('section')?.scrollIntoView({ behavior: reducedMotion ? 'instant' : 'smooth' })
  }

  return (
    <div className="landing-page" ref={page}>
      <div className="landing-grid">
        <Navbar />
        <main>
          <section className="landing-hero" aria-labelledby="landing-title">
            <div className="landing-title-block">
              <p className="landing-eyebrow">Collaborative video editor</p>
              <h1 id="landing-title">
                <span className="landing-title-line"><span>Edit together.</span></span>{' '}
                <span className="landing-title-line"><span>Stay in sync<span className="landing-title-accent">.</span></span></span>
              </h1>
            </div>
            <span className="landing-rule" aria-hidden="true" />
            <div className="landing-intro">
              <p>A real-time video editor for shared timelines, faster feedback, and better cuts.</p>
              <div className="landing-actions">
                <a className="landing-button" href={projectsHref}>Launch Editor</a>
                {repositoryUrl && (
                  <a className="landing-button landing-button-outline" href={repositoryUrl}>View GitHub</a>
                )}
              </div>
            </div>
          </section>
          <EditorShowcase cut={cut} playback={playback} onViewCollaboration={showCollaboration} />
          <CollaborationDemo cut={cut} playback={playback} onChooseCut={chooseCut} onTrimCut={setCut} />
          <StartEditing />
        </main>
      </div>
    </div>
  )
}
