import { lazy, Suspense, useEffect, useState } from 'react'
import { useEditor } from './features/editor/state/store'
import { parseRoute, type Route } from './route'
import './App.css'

const LandingPage = lazy(() => import('./features/landing/LandingPage'))
const EditorView = lazy(() => import('./features/editor/EditorView'))
const Lobby = lazy(() => import('./features/lobby/components/Lobby').then(m => ({ default: m.Lobby })))

function App() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash))

  useEffect(() => {
    const handleHashChange = () => {
      setRoute(parseRoute(window.location.hash))
    }
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
  }, [])

  useEffect(() => {
    if (route.view !== 'editor') {
      useEditor.getState().reset()
    }
  }, [route.view])

  if (route.view === 'home') {
    return (
      <Suspense fallback={null}>
        <LandingPage />
      </Suspense>
    )
  }

  if (route.view === 'editor') {
    return (
      <Suspense fallback={null}>
        <EditorView roomId={route.roomId} />
      </Suspense>
    )
  }

  return (
    <Suspense fallback={null}>
      <Lobby
        onEnterRoom={id => {
          window.location.hash = `#/room/${encodeURIComponent(id)}`
        }}
      />
    </Suspense>
  )
}

export default App
