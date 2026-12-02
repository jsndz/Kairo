import { memo, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { DndContext } from '@dnd-kit/core'
import {
  AudioLines,
  Bookmark,
  Captions,
  Copy,
  Film,
  GripVertical,
  Lock,
  LockOpen,
  Magnet,
  Maximize2,
  Minus,
  Plus,
  Scissors,
  Trash2,
  Type,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { duration, type Clip, type Media, type TextOverlay } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import { projectSocket } from '../../api/ws.ts'
import { type Playback } from '../../state/playback.ts'
import { useTimelineScale } from '../../hooks/useTimelineScale.ts'
import { useTimelineDrag } from '../../hooks/useTimelineDrag.ts'
import { useTimelinePresence } from '../../hooks/useTimelinePresence.ts'
import { calculateTickStep } from '../../domain/timeline/math.ts'
import { clipsInMarquee, type MarqueeRect } from '../../domain/timeline/marquee.ts'
import { KAIRO_DND_MIME } from '../Sidebar/LibraryPanels.tsx'
import { Ruler } from './Ruler.tsx'
import { Playhead } from './Playhead.tsx'
import { TimelineClip } from './TimelineClip.tsx'
import { ClipContextMenu } from './ClipContextMenu.tsx'

const PeerOverlay = memo(function PeerOverlay({ scale, maxFrame }: { scale: number; maxFrame: number }) {
  const peerPresence = useEditor(state => state.peerPresence)
  if (!peerPresence) return null
  return (
    <>
      {peerPresence.playhead !== undefined && (
        <div
          className="peer-playhead"
          style={{ left: Math.min(peerPresence.playhead, maxFrame) * scale }}
          title="Peer playhead"
        />
      )}
      {peerPresence.cursor && (
        <div
          className="peer-cursor"
          style={{
            transform: `translate(${peerPresence.cursor.x}px, ${peerPresence.cursor.y}px)`,
          }}
          aria-hidden="true"
        >
          <svg
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            className="peer-cursor-pointer"
          >
            <path
              d="M5.65376 12.3673H5.46026L5.31717 12.4976L0.500002 16.8829L0.500002 1.19841L11.7841 12.3673H5.65376Z"
              fill="var(--accent-twilight)"
              stroke="var(--canvas)"
              strokeWidth="1.2"
            />
          </svg>
          <span className="peer-cursor-tag">Peer</span>
        </div>
      )}
    </>
  )
})

export const Timeline = memo(function Timeline({
  media,
  player,
  onContentHeightChange,
}: {
  media: Media[]
  player: Playback
  onContentHeightChange?: (height: number) => void
}) {
  const project = useEditor(state => state.project)
  const dispatch = useEditor(state => state.dispatch)
  const split = useEditor(state => state.split)
  const remove = useEditor(state => state.remove)
  const duplicateSelected = useEditor(state => state.duplicateSelected)
  const rippleDelete = useEditor(state => state.rippleDelete)
  const snapEnabled = useEditor(state => state.snapEnabled)
  const toggleSnap = useEditor(state => state.toggleSnap)
  const snapGuideFrame = useEditor(state => state.snapGuideFrame)
  const addTextClip = useEditor(state => state.addTextClip)
  const addMediaToTrack = useEditor(state => state.addMediaToTrack)
  const importSRT = useEditor(state => state.importSRT)
  const addMarker = useEditor(state => state.addMarker)
  const setCanvasSize = useEditor(state => state.setCanvasSize)
  const selected = useEditor(state => state.selected)
  const select = useEditor(state => state.select)
  const selectIds = useEditor(state => state.selectIds)
  const dragFeedback = useEditor(state => state.dragFeedback)
  const peerPresence = useEditor(state => Boolean(state.peerPresence))
  const proposeConsensus = useEditor(state => state.proposeConsensus)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const srtInputRef = useRef<HTMLInputElement>(null)
  const didInitialFitRef = useRef(false)
  const [contextMenu, setContextMenu] = useState<{ clip: Clip; x: number; y: number; playheadFrame: number } | null>(null)
  const [trackHeights, setTrackHeights] = useState<Record<string, number>>({})
  const [renamingTrackId, setRenamingTrackId] = useState<string | null>(null)
  const [trackNameDraft, setTrackNameDraft] = useState('')
  const [draggingTrackId, setDraggingTrackId] = useState<string | null>(null)
  const [marquee, setMarquee] = useState<MarqueeRect | null>(null)

  useTimelinePresence(player, selected)

  const { zoom, setZoom, zoomIn, zoomOut, scale, extent, ticks } = useTimelineScale(project.clips)
  const tickStep = useMemo(() => calculateTickStep(extent, scale), [extent, scale])

  useEffect(() => {
    if (didInitialFitRef.current || project.clips.length === 0) return
    didInitialFitRef.current = true
    const viewport = scrollRef.current?.clientWidth ?? 800
    const totalFrames = Math.max(30, duration(project.clips))
    const targetZoom = Math.max(25, Math.min(250, Math.round((viewport / (totalFrames * 2)) * 25) * 25))
    setZoom(targetZoom)
  }, [project.clips, setZoom])

  const { sensors, handleDragStart, handleDragMove, handleDragEnd } = useTimelineDrag({
    clips: project.clips,
    tracks: project.tracks,
    scale,
    getPlayheadFrame: () => player.current?.getCurrentFrame() ?? 0,
    scrollContainerRef: scrollRef,
    onMoveClip: (clipId, trackId, at) => {
      void dispatch({ type: 'move', clipId, trackId, at })
    },
  })

  function fitToWindow() {
    const viewport = scrollRef.current?.clientWidth ?? 800
    const totalFrames = Math.max(30, duration(project.clips))
    const targetZoom = Math.max(25, Math.min(250, Math.round((viewport / (totalFrames * 2)) * 25) * 25))
    setZoom(targetZoom)
  }

  const assets = useMemo(() => new Map(Object.values(project.assets).map(a => [a.id, a])), [project.assets])
  const sources = useMemo(() => new Map(media.map(m => [m.id, m])), [media])

  const videoTracksCount = project.tracks.filter(t => t.kind === 'video').length
  const audioTracksCount = project.tracks.filter(t => t.kind === 'audio').length

  useEffect(() => {
    if (!onContentHeightChange) return
    const tracksTotal = project.tracks.reduce((sum, t) => sum + (trackHeights[t.id] ?? 55), 0)
    // 48px timeline heading + 34px ruler + tracksTotal + 2px borders
    onContentHeightChange(48 + 34 + tracksTotal + 2)
  }, [onContentHeightChange, project.tracks, trackHeights])

  let videoIndex = 0
  let audioIndex = 0

  return (
    <section className="timeline-panel" aria-label="Timeline">
      <div className="panel-heading timeline-heading">
        <div className="timeline-tools">
          <h2>Timeline</h2>
          <Button
            variant="ghost"
            size="icon"
            title="Add video track"
            aria-label="Add video track"
            onClick={() => {
              const op = { type: 'add-track' as const, trackId: crypto.randomUUID(), kind: 'video' as const }
              if (peerPresence) {
                void proposeConsensus(op, 'Add Video Track')
              } else {
                void dispatch(op)
              }
            }}
          >
            <Plus />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Add audio track"
            aria-label="Add audio track"
            onClick={() => {
              const op = { type: 'add-track' as const, trackId: crypto.randomUUID(), kind: 'audio' as const }
              if (peerPresence) {
                void proposeConsensus(op, 'Add Audio Track')
              } else {
                void dispatch(op)
              }
            }}
          >
            <AudioLines size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Split at playhead (S)"
            aria-label="Split at playhead"
            disabled={!selected}
            onClick={() => {
              if (selected) split(player.current?.getCurrentFrame() ?? 0)
            }}
          >
            <Scissors />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Duplicate clip (Ctrl+D)"
            aria-label="Duplicate clip"
            disabled={!selected}
            onClick={duplicateSelected}
          >
            <Copy size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Delete clip (Del) · Shift+Del for Ripple Delete"
            aria-label="Delete clip"
            disabled={!selected}
            onClick={event => {
              if (!selected) return
              if (event.shiftKey) {
                rippleDelete()
              } else {
                remove()
              }
            }}
          >
            <Trash2 />
          </Button>
          <Button
            variant={snapEnabled ? 'secondary' : 'ghost'}
            size="icon"
            title="Toggle snapping (N)"
            aria-label="Toggle snapping"
            aria-pressed={snapEnabled}
            onClick={toggleSnap}
          >
            <Magnet size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Add text overlay"
            aria-label="Add text overlay"
            onClick={() => addTextClip(player.current?.getCurrentFrame() ?? 0)}
          >
            <Type size={15} />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            title="Import SRT/VTT captions"
            aria-label="Import SRT/VTT captions"
            onClick={() => srtInputRef.current?.click()}
          >
            <Captions size={15} />
          </Button>
          <input
            ref={srtInputRef}
            type="file"
            hidden
            accept=".srt,.vtt,text/plain"
            onChange={event => {
              const file = event.currentTarget.files?.[0]
              if (file) void file.text().then(text => importSRT(text))
              event.currentTarget.value = ''
            }}
          />
          <Button
            variant="ghost"
            size="icon"
            title="Add timeline marker (M)"
            aria-label="Add timeline marker"
            onClick={() => addMarker(player.current?.getCurrentFrame() ?? 0)}
          >
            <Bookmark size={15} />
          </Button>
          <select
            aria-label="Canvas aspect ratio"
            className="number-input"
            style={{ width: 78, height: 28, fontSize: 11 }}
            value={`${project.width || 1280}x${project.height || 720}`}
            onChange={event => {
              const [w, h] = event.target.value.split('x').map(Number)
              if (w && h) setCanvasSize(w, h)
            }}
          >
            <option value="1280x720">16:9 HD</option>
            <option value="1920x1080">16:9 FHD</option>
            <option value="1080x1920">9:16</option>
            <option value="1080x1080">1:1</option>
            <option value="1080x1350">4:5</option>
          </select>
        </div>
        <div className="zoom-controls">
          <Button
            variant="ghost"
            size="icon-sm"
            title="Fit timeline to window"
            aria-label="Fit timeline to window"
            onClick={fitToWindow}
          >
            <Maximize2 size={14} />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom out"
            disabled={zoom <= 25}
            onClick={zoomOut}
          >
            <Minus />
          </Button>
          <input
            aria-label="Timeline zoom"
            type="range"
            min={25}
            max={250}
            step={25}
            value={zoom}
            onChange={event => setZoom(+event.target.value)}
          />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Zoom in"
            disabled={zoom >= 250}
            onClick={zoomIn}
          >
            <Plus />
          </Button>
          <span className="technical zoom-value">{zoom}%</span>
        </div>
      </div>

      <div className="timeline-grid">
        <div className="track-labels">
          <div className="ruler-label technical">TRACKS</div>
          {project.tracks.map(track => {
            const count = track.kind === 'video' ? ++videoIndex : ++audioIndex
            const canDelete =
              track.kind === 'video'
                ? videoTracksCount > 1
                : track.kind === 'audio'
                  ? audioTracksCount > 1
                  : project.tracks.length > 1
            const rowH = trackHeights[track.id] ?? 55
            const displayName = track.name || (track.kind === 'video' ? `Video ${count}` : track.kind === 'subtitle' ? 'Captions' : `Audio ${count}`)

            return (
              <div
                key={track.id}
                className="track-label-row"
                style={{ height: rowH, position: 'relative' }}
                draggable
                onDragStart={() => setDraggingTrackId(track.id)}
                onDragOver={e => {
                  if (draggingTrackId && draggingTrackId !== track.id) e.preventDefault()
                }}
                onDrop={() => {
                  if (!draggingTrackId || draggingTrackId === track.id) return
                  const ids = project.tracks.map(t => t.id)
                  const from = ids.indexOf(draggingTrackId)
                  const to = ids.indexOf(track.id)
                  if (from >= 0 && to >= 0) {
                    ids.splice(from, 1)
                    ids.splice(to, 0, draggingTrackId)
                    void dispatch({ type: 'reorder-tracks', trackIds: ids })
                  }
                  setDraggingTrackId(null)
                }}
                onDragEnd={() => setDraggingTrackId(null)}
              >
                <div className="track-label-info">
                  <GripVertical size={12} style={{ opacity: 0.45, cursor: 'grab', flexShrink: 0 }} />
                  {track.kind === 'video' ? <Film size={14} /> : track.kind === 'subtitle' ? <Captions size={14} /> : <AudioLines size={14} />}
                  {renamingTrackId === track.id ? (
                    <input
                      type="text"
                      autoFocus
                      className="number-input"
                      style={{ padding: '1px 4px', fontSize: 12, width: 84 }}
                      value={trackNameDraft}
                      onChange={e => setTrackNameDraft(e.target.value)}
                      onBlur={() => {
                        setRenamingTrackId(null)
                        void dispatch({ type: 'rename-track', trackId: track.id, name: trackNameDraft })
                      }}
                      onKeyDown={e => {
                        if (e.key === 'Enter') e.currentTarget.blur()
                        if (e.key === 'Escape') setRenamingTrackId(null)
                      }}
                    />
                  ) : (
                    <span
                      title="Double-click to rename · Drag to reorder"
                      onDoubleClick={() => {
                        setRenamingTrackId(track.id)
                        setTrackNameDraft(displayName)
                      }}
                      style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'text' }}
                    >
                      {displayName}
                    </span>
                  )}
                </div>
                <div
                  className="track-height-handle"
                  title="Drag to resize track height"
                  onPointerDown={e => {
                    e.stopPropagation()
                    const startY = e.clientY
                    const startH = rowH
                    const onMove = (ev: PointerEvent) => {
                      const nextH = Math.max(44, Math.min(120, startH + (ev.clientY - startY)))
                      setTrackHeights(prev => ({ ...prev, [track.id]: nextH }))
                    }
                    const onUp = () => {
                      window.removeEventListener('pointermove', onMove)
                      window.removeEventListener('pointerup', onUp)
                    }
                    window.addEventListener('pointermove', onMove)
                    window.addEventListener('pointerup', onUp)
                  }}
                />
                <div className="track-label-actions" style={{ display: 'flex', gap: 2 }}>
                  <Button
                    variant={track.muted ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    title={track.muted ? 'Unmute track' : 'Mute track'}
                    aria-label={track.muted ? 'Unmute track' : 'Mute track'}
                    aria-pressed={Boolean(track.muted)}
                    onClick={() =>
                      void dispatch({
                        type: 'track-state',
                        trackId: track.id,
                        muted: !track.muted,
                        locked: Boolean(track.locked),
                      })
                    }
                  >
                    {track.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  </Button>
                  <Button
                    variant={track.locked ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    title={track.locked ? 'Unlock track' : 'Lock track'}
                    aria-label={track.locked ? 'Unlock track' : 'Lock track'}
                    aria-pressed={Boolean(track.locked)}
                    onClick={() =>
                      void dispatch({
                        type: 'track-state',
                        trackId: track.id,
                        muted: Boolean(track.muted),
                        locked: !track.locked,
                      })
                    }
                  >
                    {track.locked ? <Lock size={13} /> : <LockOpen size={13} />}
                  </Button>
                  {canDelete && (
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="delete-track-btn"
                    title={`Delete ${track.kind} track`}
                    aria-label={`Delete ${track.kind} track`}
                    onClick={() => {
                      const op = { type: 'delete-track' as const, trackId: track.id }
                      if (peerPresence) {
                        void proposeConsensus(op, `Delete ${track.kind === 'video' ? 'Video' : 'Audio'} Track`)
                      } else {
                        void dispatch(op)
                      }
                    }}
                  >
                    <Trash2 size={13} />
                  </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <div
          className="timeline-scroll"
          ref={scrollRef}
          onWheel={e => {
            if (e.ctrlKey || e.metaKey) {
              e.preventDefault()
              if (e.deltaY < 0) {
                zoomIn()
              } else if (e.deltaY > 0) {
                zoomOut()
              }
            }
          }}
        >
          <div
            ref={contentRef}
            className="timeline-content"
            style={{
              width: Math.max(800, extent * scale),
              minWidth: '100%',
              '--tick': `${tickStep * scale}px`,
            } as CSSProperties}
            onPointerDown={e => {
              if (e.button !== 0 || e.target !== e.currentTarget && !(e.target as HTMLElement).classList.contains('track-lane')) return
              const rect = e.currentTarget.getBoundingClientRect()
              const startX = e.clientX - rect.left
              const startY = e.clientY - rect.top
              let moved = false
              const onMove = (ev: PointerEvent) => {
                const curX = ev.clientX - rect.left
                const curY = ev.clientY - rect.top
                if (Math.abs(curX - startX) > 4 || Math.abs(curY - startY) > 4) {
                  moved = true
                  setMarquee({
                    left: Math.min(startX, curX),
                    top: Math.min(startY, curY),
                    right: Math.max(startX, curX),
                    bottom: Math.max(startY, curY),
                  })
                }
              }
              const onUp = (ev: PointerEvent) => {
                window.removeEventListener('pointermove', onMove)
                window.removeEventListener('pointerup', onUp)
                if (!moved) {
                  select(null)
                  setMarquee(null)
                  return
                }
                const curX = ev.clientX - rect.left
                const curY = ev.clientY - rect.top
                const finalRect = {
                  left: Math.min(startX, curX),
                  top: Math.min(startY, curY),
                  right: Math.max(startX, curX),
                  bottom: Math.max(startY, curY),
                }
                const hit = clipsInMarquee(project.clips, project.tracks, trackHeights, 55, 34, scale, finalRect)
                selectIds(hit)
                setMarquee(null)
              }
              window.addEventListener('pointermove', onMove)
              window.addEventListener('pointerup', onUp)
            }}
            onPointerMove={event => {
              const rect = event.currentTarget.getBoundingClientRect()
              const x = Math.round(event.clientX - rect.left)
              const y = Math.round(event.clientY - rect.top)
              projectSocket.sendPresence({ cursor: { x, y } })
            }}
            onPointerLeave={() => {
              projectSocket.sendPresence({ cursor: null })
            }}
          >
            <Ruler
              player={player}
              scale={scale}
              frames={duration(project.clips)}
              ticks={ticks}
            />
            <DndContext
              sensors={sensors}
              onDragStart={event => {
                const id = String(event.active.id)
                if (!useEditor.getState().selectedIds.includes(id)) {
                  select(id)
                }
                handleDragStart(event)
              }}
              onDragMove={handleDragMove}
              onDragEnd={handleDragEnd}
            >
              {project.tracks.map(track => {
                const trackClips = project.clips.filter(c => c.trackId === track.id)
                const isDest = dragFeedback?.trackId === track.id
                const rowH = trackHeights[track.id] ?? 55
                return (
                  <div
                    key={track.id}
                    data-track-id={track.id}
                    className={`track-lane ${isDest ? (dragFeedback?.invalid ? 'dest-invalid' : 'dest-valid') : ''}`}
                    style={{ height: rowH }}
                    aria-label={track.kind}
                    onDragOver={e => {
                      if (e.dataTransfer.types.includes(KAIRO_DND_MIME) && !track.locked) e.preventDefault()
                    }}
                    onDrop={e => {
                      const raw = e.dataTransfer.getData(KAIRO_DND_MIME)
                      if (!raw || track.locked) return
                      e.preventDefault()
                      const rect = e.currentTarget.getBoundingClientRect()
                      const dropFrame = Math.max(0, Math.round((e.clientX - rect.left) / scale))
                      try {
                        const parsed = JSON.parse(raw) as { kind?: string; text?: TextOverlay; mediaId?: string }
                        if (parsed.kind === 'text' && parsed.text) {
                          addTextClip(dropFrame, parsed.text, track.id)
                        } else if (parsed.kind === 'media' && parsed.mediaId) {
                          addMediaToTrack(parsed.mediaId, track.id, dropFrame)
                        }
                      } catch {
                        /* Ignore invalid drop payload. */
                      }
                    }}
                  >
                    {trackClips.map(clip => {
                      const asset = assets.get(clip.mediaId)
                      const isVirtual = clip.kind === 'text' || clip.kind === 'subtitle'
                      if (!asset && !isVirtual) return null
                      return (
                        <TimelineClip
                          key={clip.id}
                          clip={clip}
                          asset={asset}
                          source={sources.get(clip.mediaId)}
                          scale={scale}
                          onContextMenu={(c, x, y) =>
                            setContextMenu({ clip: c, x, y, playheadFrame: player.current?.getCurrentFrame() ?? 0 })
                          }
                        />
                      )
                    })}
                  </div>
                )
              })}
              {dragFeedback && (
                <div className={`new-track-dropzone ${dragFeedback.trackId === '__new__' ? 'active' : ''}`}>
                  Drop here to create a new track
                </div>
              )}
            </DndContext>
            {marquee && (
              <div
                className="marquee-box"
                style={{
                  left: marquee.left,
                  top: marquee.top,
                  width: marquee.right - marquee.left,
                  height: marquee.bottom - marquee.top,
                }}
                aria-hidden="true"
              />
            )}
            <Playhead player={player} scale={scale} />
            {snapGuideFrame !== null && (
              <div
                className="snap-guide"
                style={{
                  position: 'absolute',
                  top: 0,
                  bottom: 0,
                  left: snapGuideFrame * scale,
                  width: 1,
                  backgroundColor: 'var(--accent-twilight, #38bdf8)',
                  pointerEvents: 'none',
                  zIndex: 30,
                }}
                aria-hidden="true"
              />
            )}
            <PeerOverlay scale={scale} maxFrame={duration(project.clips) - 1} />
          </div>
        </div>
      </div>
      {contextMenu && (
        <ClipContextMenu
          clip={contextMenu.clip}
          x={contextMenu.x}
          y={contextMenu.y}
          playheadFrame={contextMenu.playheadFrame}
          onClose={() => setContextMenu(null)}
        />
      )}
    </section>
  )
})
