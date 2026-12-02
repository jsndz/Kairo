import { lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import type { PlayerRef } from '@remotion/player'
import { ArrowLeft, Check, Download, FolderPlus, PanelRightOpen, Redo2, Share2, Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { KairoLogo } from '@/components/KairoLogo'
import {
  ToolSidebar,
  LibraryDrawer,
  Preview,
  Timeline,
  Inspector,
  PermissionPrompt,
  ConsensusModal,
  KeyboardShortcutHelp,
  restoreMedia,
  useLocalMedia,
  useEditor,
  useAvailableMedia,
  useNoticeDismiss,
  useKeyboardShortcuts,
  useWorkspaceLayout,
  exportProjectToJSON,
  type SidebarTab,
} from './features/editor'
import { ExportDialogProvider, ExportModal, ExportTriggerButton, useExportStore } from './features/export'
import { Lobby, saveRecentRoom } from './features/lobby'
import { parseRoute, type Route } from './route'
import './App.css'

const LandingPage = lazy(() => import('./features/landing/LandingPage'))

function EditorView({ roomId }: { roomId: string }) {
  const player = useRef<PlayerRef>(null)
  const [copied, setCopied] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('media')
  const showShortcuts = useCallback(() => setShortcutsOpen(true), [])
  const exportOpen = useExportStore(state => state.isOpen)
  const [timelineContentHeight, setTimelineContentHeight] = useState<number | undefined>(undefined)
  const { layout, startResize, resetDivider, setMediaCollapsed, setInspectorCollapsed } =
    useWorkspaceLayout(timelineContentHeight)

  const project = useEditor(state => state.project)
  const canUndo = useEditor(state => state.canUndo)
  const canRedo = useEditor(state => state.canRedo)
  const connected = useEditor(state => state.connected)
  const peerPresence = useEditor(state => state.peerPresence)
  const consensusOpen = useEditor(state => Boolean(state.activeConsensus))
  const files = useLocalMedia(state => state.files)
  const notice = useEditor(state => state.notice)
  const setNotice = useEditor(state => state.setNotice)
  const ready = useEditor(state => state.ready)
  const error = useEditor(state => state.error)
  const add = useEditor(state => state.add)
  const revision = useEditor(state => state.revision)

  const { available, markFailed } = useAvailableMedia(project.assets, files)
  const hasIncompleteAssets = project.clips.some(
    c =>
      c.kind !== 'text' &&
      c.kind !== 'subtitle' &&
      Boolean(c.mediaId) &&
      project.assets[c.mediaId]?.status !== 'completed',
  )

  useEffect(() => {
    void useEditor.getState().initialize(roomId)
  }, [roomId])

  useEffect(() => {
    if (ready) {
      void restoreMedia()
      saveRecentRoom({ roomId, name: project.name })
    }
  }, [ready, roomId, project.name])

  useNoticeDismiss(notice, setNotice)
  useKeyboardShortcuts(player, ready && connected && !exportOpen && !shortcutsOpen && !consensusOpen, showShortcuts)

  function handleDownloadProject() {
    exportProjectToJSON(project)
    setNotice('Project data downloaded. Media files are stored separately.')
  }

  function handleShareLink() {
    const inviteUrl =
      window.location.origin + window.location.pathname + '#/room/' + encodeURIComponent(roomId)
    navigator.clipboard.writeText(inviteUrl).catch(() => {})
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
    setNotice('Invite link copied to clipboard! Share it with your collaborator.')
  }

  function handleLeaveRoom() {
    window.location.hash = '#/'
  }

  if (!ready) {
    return (
      <main className="dark editor-shell">
        <div className="media-empty">
          <p role={error ? 'alert' : 'status'}>{error ?? 'Joining collaboration room…'}</p>
          <div className="mt-4 flex items-center justify-center gap-3">
            {error && (
              <Button variant="outline" onClick={() => void useEditor.getState().initialize(roomId)}>
                Retry
              </Button>
            )}
            <Button variant="ghost" onClick={handleLeaveRoom}>
              Leave Room
            </Button>
          </div>
        </div>
      </main>
    )
  }

  return (
    <main
      className="dark editor-shell editor-shell-ready"
      style={
        {
          '--media-w': layout.mediaCollapsed ? '0px' : `${layout.mediaWidth}px`,
          '--inspector-w': layout.inspectorCollapsed ? '32px' : `${layout.inspectorWidth}px`,
          '--timeline-h': `${layout.timelineHeight}px`,
        } as CSSProperties
      }
    >
      <header className="editor-header">
        <div className="editor-room-controls">
          <Button
            variant="ghost"
            size="sm"
            onClick={handleLeaveRoom}
            className="leave-room-button gap-1.5 px-2 text-xs text-body"
            aria-label="Leave Room"
            title="Leave Room"
          >
            <ArrowLeft size={15} />
            <span>Leave Room</span>
          </Button>
          <div className="h-4 w-px bg-hairline" />
          <div className="brand">
            <span className="brand-mark">
              <KairoLogo size={18} />
            </span>
            <span>Kairo</span>
          </div>
        </div>

        <div className="project-heading">
          <input
            key={project.name}
            aria-label="Room name"
            defaultValue={project.name}
            maxLength={80}
            onBlur={event => {
              const name = event.currentTarget.value.trim()
              const editor = useEditor.getState()
              if (name && name !== editor.project.name) editor.dispatch({ type: 'rename', name })
              else event.currentTarget.value = editor.project.name
            }}
            onKeyDown={event => {
              if (event.key === 'Enter') event.currentTarget.blur()
            }}
          />
          <span className={`local-status ${connected ? 'text-body' : 'text-accent-sunset-soft'}`}>
            <span className="status-marker bg-accent-sunset" aria-hidden="true" />
            {connected ? 'Room Active' : 'Connecting…'}
          </span>
          {peerPresence && (
            <span className="local-status text-accent-twilight" title="Peer connected">
              <span className="status-marker bg-accent-twilight" aria-hidden="true" /> Peer in room
            </span>
          )}
        </div>

        <div className="header-actions">
          <Button
            variant="outline"
            size="sm"
            onClick={handleShareLink}
            className="share-invite-button gap-1.5 px-2.5 text-xs"
            aria-label={copied ? 'Copied Link!' : 'Share Invite'}
            title="Copy invite link to clipboard"
          >
            {copied ? <Check size={14} className="text-accent-sunset" /> : <Share2 size={14} />}
            <span>{copied ? 'Copied Link!' : 'Share Invite'}</span>
          </Button>
          <div className="history-actions">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Undo"
              title="Undo"
              disabled={!canUndo}
              onClick={() => useEditor.getState().undo()}
            >
              <Undo2 />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Redo"
              title="Redo"
              disabled={!canRedo}
              onClick={() => useEditor.getState().redo()}
            >
              <Redo2 />
            </Button>
          </div>
          <Button
            variant="outline"
            size="icon"
            aria-label="Reset timeline"
            title="Reset timeline"
            onClick={() => {
              const editor = useEditor.getState()
              player.current?.pause()
              player.current?.seekTo(0)
              if (peerPresence) {
                void editor.proposeConsensus({ type: 'reset' }, 'Reset Timeline')
              } else {
                void editor.dispatch({ type: 'reset' })
              }
            }}
          >
            <FolderPlus />
          </Button>
          <Button variant="outline" className="download-button" aria-label="Download project data" onClick={handleDownloadProject}>
            <Download /> <span>Download</span>
          </Button>
          <KeyboardShortcutHelp open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
          <ExportTriggerButton />
        </div>
      </header>
      <div className="editor-workspace">
        <ToolSidebar
          activeTab={sidebarTab}
          collapsed={layout.mediaCollapsed}
          onSelectTab={tab => {
            if (!layout.mediaCollapsed && sidebarTab === tab) {
              setMediaCollapsed(true)
            } else {
              setSidebarTab(tab)
              setMediaCollapsed(false)
            }
          }}
        />
        {!layout.mediaCollapsed && (
          <LibraryDrawer
            tab={sidebarTab}
            media={available}
            playheadFrame={player.current?.getCurrentFrame() ?? 0}
            onAdd={add}
            onCollapse={() => setMediaCollapsed(true)}
          />
        )}
        <div
          className="panel-resizer-v"
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize · Double-click to reset"
          onPointerDown={startResize('media')}
          onDoubleClick={() => resetDivider('media')}
        />
        <Preview clips={project.clips} tracks={project.tracks} media={available} player={player} onMediaError={markFailed} />
        <div
          className="panel-resizer-v"
          role="separator"
          aria-orientation="vertical"
          title="Drag to resize · Double-click to reset"
          onPointerDown={startResize('inspector')}
          onDoubleClick={() => resetDivider('inspector')}
        />
        {layout.inspectorCollapsed ? (
          <button
            type="button"
            className="collapsed-inspector-tab"
            title="Expand Inspector"
            aria-label="Expand Inspector"
            onClick={() => setInspectorCollapsed(false)}
          >
            <PanelRightOpen size={15} />
          </button>
        ) : (
          <Inspector media={available} />
        )}
      </div>
      <div
        className="panel-resizer-h"
        role="separator"
        aria-orientation="horizontal"
        title="Drag to resize timeline · Double-click to reset"
        onPointerDown={startResize('timeline')}
        onDoubleClick={() => resetDivider('timeline')}
      />
      <Timeline media={available} player={player} onContentHeightChange={setTimelineContentHeight} />
      <PermissionPrompt />
      <ConsensusModal />
      <ExportModal
        revision={revision}
        clipsCount={project.clips.length}
        hasIncompleteAssets={hasIncompleteAssets}
        projectId={roomId}
        clips={project.clips}
        tracks={project.tracks}
        media={available}
      />
      {error && (
        <div className="editor-toast" role="alert">
          {error}
          <Button variant="ghost" size="sm" onClick={() => useEditor.setState({ error: null })}>
            Dismiss
          </Button>
        </div>
      )}
      {notice && (
        <div className="editor-toast" role="status">
          {notice}{' '}
          <Button variant="ghost" size="sm" onClick={() => setNotice(null)}>
            Dismiss
          </Button>
        </div>
      )}
      {ready && !connected && (
        <div
          className="fixed inset-0 bg-canvas/60 backdrop-blur-xs flex items-center justify-center z-50"
          role="alert"
        >
          <div className="bg-canvas-card border border-canvas-mid rounded-sm p-6 max-w-sm text-center">
            <h3 className="font-semibold text-lg text-foreground mb-2">Connection Lost</h3>
            <p className="text-body text-sm mb-4">
              Reconnecting to the collaboration room… Editing is paused until connection is restored.
            </p>
            <div className="inline-block motion-safe:animate-spin w-5 h-5 border-2 border-accent-sunset border-t-transparent rounded-full" />
          </div>
        </div>
      )}
    </main>
  )
}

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
      <ExportDialogProvider>
        <EditorView roomId={route.roomId} />
      </ExportDialogProvider>
    )
  }

  return (
    <Lobby
      onEnterRoom={id => {
        window.location.hash = `#/room/${encodeURIComponent(id)}`
      }}
    />
  )
}

export default App
