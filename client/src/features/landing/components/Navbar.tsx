import { Aperture } from 'lucide-react'
import { projectsHref, repositoryUrl } from '../config/navigation'

export function Navbar() {
  return (
    <header className="landing-nav">
      <nav className="landing-nav-inner" aria-label="Main navigation">
        <a className="landing-wordmark" href={import.meta.env.BASE_URL}>
          <Aperture size={24} aria-hidden="true" />
          Kairo
        </a>
        <div className="landing-nav-actions">
          {repositoryUrl && (
            <a href={repositoryUrl}>GitHub</a>
          )}
          <a href={projectsHref}>Launch Editor</a>
        </div>
      </nav>
    </header>
  )
}
