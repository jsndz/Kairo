import { Link2, Plus, Scissors } from 'lucide-react'
import { projectsHref } from '../config/navigation'

const steps = [
  { icon: Plus, title: 'Create a room', detail: 'Give your project a shared workspace.' },
  { icon: Link2, title: 'Share the invite', detail: 'Bring in your editing partner with a link.' },
  { icon: Scissors, title: 'Cut together', detail: 'See your partner’s playhead and selections as you edit.' },
]

export function StartEditing() {
  return (
    <section className="landing-start" aria-labelledby="start-title">
      <span className="landing-end-rule" aria-hidden="true" />
      <div className="landing-start-heading">
        <div>
          <p className="landing-section-label">From room to rough cut</p>
          <h2 id="start-title" className="landing-section-title">Start with an invite.</h2>
        </div>
        <a className="landing-button" href={projectsHref}>Launch Editor</a>
      </div>
      <ol className="landing-start-steps">
        {steps.map(({ icon: Icon, title, detail }) => (
          <li key={title}>
            <Icon size={18} aria-hidden="true" />
            <div>
              <h3>{title}</h3>
              <p>{detail}</p>
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}
