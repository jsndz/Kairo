import { memo, useState } from 'react'
import { useDraggable } from '@dnd-kit/core'
import { MAX_FRAMES, timecode, type Asset, type Clip, type Media } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import { calculateDragTransformX } from '../../domain/timeline/drag.ts'
import { KAIRO_DND_MIME } from '../Sidebar/LibraryPanels.tsx'
import { ClipContent } from './ClipContent.tsx'
import { TrimHandle } from './TrimHandle.tsx'

export const TimelineClip = memo(function TimelineClip({
  clip,
  asset,
  source,
  scale,
  onContextMenu,
}: {
  clip: Clip
  asset?: Asset
  source?: Media
  scale: number
  onContextMenu?: (clip: Clip, x: number, y: number) => void
}) {
  const selected = useEditor(state => state.selected === clip.id || state.selectedIds.includes(clip.id))
  const peerSelected = useEditor(state => state.peerPresence?.selected === clip.id)
  const toggleSelect = useEditor(state => state.toggleSelect)
  const trackLocked = useEditor(state => Boolean(state.project.tracks.find(t => t.id === clip.trackId)?.locked))
  const dragFeedback = useEditor(state => (state.dragFeedback?.clipId === clip.id ? state.dragFeedback : null))
  const owner = useEditor(state => state.owners[clip.id])
  const ownershipState = useEditor(state => state.ownershipStates[clip.id])
  const myClientId = useEditor(state => state.myClientId)
  const isPending = useEditor(state => state.outgoingPermission?.clipId === clip.id)
  const requestPermission = useEditor(state => state.requestPermission)
  const dispatch = useEditor(state => state.dispatch)

  const isOwner = Boolean(myClientId && owner === myClientId)
  const isPeerOwner = Boolean(owner && owner !== myClientId)
  const isPreserved = Boolean(ownershipState?.preserved)
  const isIdle = Boolean(ownershipState?.idle && !isPreserved)

  const isLocked = isPeerOwner || trackLocked

  const { attributes, listeners, setNodeRef, transform } = useDraggable({
    id: clip.id,
    disabled: isLocked,
  })
  const [preview, setPreview] = useState<Clip | null>(null)
  const [dropZone, setDropZone] = useState<'none' | 'in' | 'out' | 'body'>('none')
  const shown = preview ?? clip

  const ownershipClass = isPending
    ? 'pending-transfer'
    : isPreserved
      ? 'owner-preserved'
      : isOwner
        ? 'owner-local'
        : isPeerOwner
          ? isIdle
            ? 'owner-peer-idle'
            : 'owner-peer'
          : 'owner-unassigned'

  const ownershipTitle = isPreserved
    ? isOwner
      ? 'Preserved by you (protected from takeover)'
      : 'Explicitly preserved by peer · Work in progress'
    : isPeerOwner
      ? isIdle
        ? 'Owner is idle · Requesting access will auto-grant after 30s'
        : 'Owned by peer · Click to request edit access'
      : isOwner
        ? 'Owned by you'
        : 'Unassigned · Click to edit'

  const clipKind = asset?.kind ?? clip.kind ?? 'video'
  const clipLabel = asset?.name ?? clip.text?.text ?? 'Overlay'
  const isMissing = !source && clip.kind !== 'text' && clip.kind !== 'subtitle'
  const keyframeFrames = clip.keyframes
    ? Array.from(new Set(Object.values(clip.keyframes).flat().map(k => k.frame)))
    : []

  return (
    <div
      ref={setNodeRef}
      className={`timeline-clip ${clipKind} ${selected ? 'selected' : ''} ${peerSelected ? 'peer-selected' : ''} ${ownershipClass} ${isMissing ? 'missing' : ''} ${dragFeedback?.invalid ? 'drag-invalid' : ''} ${dropZone !== 'none' ? `drop-${dropZone}` : ''}`}
      style={{
        left: shown.at * scale,
        width: Math.max(4, shown.length * scale),
        transform: transform
          ? `translate(${calculateDragTransformX(clip.at, scale, transform.x)}px, ${transform.y}px)`
          : undefined,
        backgroundImage: source?.poster
          ? `linear-gradient(180deg, color-mix(in srgb, var(--canvas) 84%, transparent), color-mix(in srgb, var(--clip-video) 46%, transparent)), url("${source.poster}")`
          : undefined,
      }}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes(KAIRO_DND_MIME) || isLocked) return
        e.preventDefault()
        const rect = e.currentTarget.getBoundingClientRect()
        const relX = (e.clientX - rect.left) / Math.max(1, rect.width)
        setDropZone(relX < 0.25 ? 'in' : relX > 0.75 ? 'out' : 'body')
      }}
      onDragLeave={() => setDropZone('none')}
      onDrop={e => {
        setDropZone('none')
        const raw = e.dataTransfer.getData(KAIRO_DND_MIME)
        if (!raw || isLocked) return
        e.preventDefault()
        e.stopPropagation()
        try {
          const parsed = JSON.parse(raw) as { kind?: string; transition?: Clip['transitionIn']; color?: Clip['color'] }
          if (parsed.kind === 'transition' && parsed.transition) {
            const rect = e.currentTarget.getBoundingClientRect()
            const isOut = e.clientX - rect.left > rect.width / 2
            void dispatch({
              type: 'clip-style',
              clipId: clip.id,
              fadeIn: clip.fadeIn ?? 0,
              fadeOut: clip.fadeOut ?? 0,
              opacity: clip.opacity,
              scale: clip.scale ?? 1,
              x: clip.x ?? 0,
              y: clip.y ?? 0,
              speed: clip.speed ?? 1,
              rotation: clip.rotation ?? 0,
              crop: clip.crop,
              fitMode: clip.fitMode,
              color: clip.color,
              text: clip.text,
              keyframes: clip.keyframes,
              transitionIn: isOut ? clip.transitionIn : parsed.transition,
              transitionOut: isOut ? parsed.transition : clip.transitionOut,
            })
          } else if (parsed.kind === 'effect' && parsed.color) {
            void dispatch({
              type: 'clip-style',
              clipId: clip.id,
              fadeIn: clip.fadeIn ?? 0,
              fadeOut: clip.fadeOut ?? 0,
              opacity: clip.opacity,
              scale: clip.scale ?? 1,
              x: clip.x ?? 0,
              y: clip.y ?? 0,
              speed: clip.speed ?? 1,
              rotation: clip.rotation ?? 0,
              crop: clip.crop,
              fitMode: clip.fitMode,
              color: parsed.color,
              text: clip.text,
              keyframes: clip.keyframes,
              transitionIn: clip.transitionIn,
              transitionOut: clip.transitionOut,
            })
          }
        } catch {
          /* Ignore invalid drop payload. */
        }
      }}
      onContextMenu={event => {
        event.preventDefault()
        event.stopPropagation()
        if (!selected) toggleSelect(clip.id, false)
        onContextMenu?.(clip, event.clientX, event.clientY)
      }}
    >
      {dragFeedback && (
        <span className={`drag-time-badge ${dragFeedback.invalid ? 'invalid' : ''}`}>
          {timecode(dragFeedback.at)}
          {dragFeedback.invalid ? ' · Overlap' : ''}
        </span>
      )}
      <button
        type="button"
        {...(isLocked ? {} : attributes)}
        {...(isLocked ? {} : listeners)}
        aria-pressed={selected}
        className="clip-body"
        title={`${clipLabel} · ${timecode(shown.length)} · ${ownershipTitle}`}
        onClick={event => toggleSelect(clip.id, event.shiftKey)}
      >
        <ClipContent asset={asset} source={source} clip={shown} />
      </button>
      {clip.transitionIn && (
        <span
          className="clip-trans-badge in"
          title={`Transition In: ${clip.transitionIn.type} (${(clip.transitionIn.durationFrames / 30).toFixed(1)}s)`}
        >
          {clip.transitionIn.type}
        </span>
      )}
      {clip.transitionOut && (
        <span
          className="clip-trans-badge out"
          title={`Transition Out: ${clip.transitionOut.type} (${(clip.transitionOut.durationFrames / 30).toFixed(1)}s)`}
        >
          {clip.transitionOut.type}
        </span>
      )}
      {clip.color?.preset && clip.color.preset !== 'none' && (
        <span className="clip-fx-badge" title={`Effect: ${clip.color.preset}`}>
          FX: {clip.color.preset}
        </span>
      )}
      {keyframeFrames.map(kfFrame => (
        <span
          key={kfFrame}
          aria-hidden="true"
          style={{
            position: 'absolute',
            bottom: 3,
            left: Math.max(2, kfFrame * scale - 3),
            width: 6,
            height: 6,
            backgroundColor: '#facc15',
            transform: 'rotate(45deg)',
            pointerEvents: 'none',
          }}
        />
      ))}

      {/* Ownership tag badge */}
      {isPeerOwner && isPreserved && <span className="clip-ownership-badge preserved">Preserved 🔒</span>}
      {isPeerOwner && !isPreserved && isIdle && <span className="clip-ownership-badge peer-idle">Peer (Idle)</span>}
      {isPeerOwner && !isPreserved && !isIdle && <span className="clip-ownership-badge peer">Peer</span>}
      {isOwner && isPreserved && <span className="clip-ownership-badge preserved">You 🔒</span>}
      {isOwner && !isPreserved && <span className="clip-ownership-badge local">You</span>}
      {isPending && <span className="clip-ownership-badge pending">Requesting…</span>}

      {/* Peer-owned context action to request edit */}
      {isPeerOwner && selected && (
        <button
          type="button"
          className="request-edit-btn"
          onClick={e => {
            e.stopPropagation()
            void requestPermission(clip.id)
          }}
          disabled={isPending}
        >
          {isPending ? 'Requesting…' : 'Request Edit'}
        </button>
      )}

      {!isLocked &&
        (['left', 'right'] as const).map(edge => (
          <TrimHandle
            key={edge}
            edge={edge}
            clip={clip}
            assetFrames={asset?.frames ?? MAX_FRAMES}
            scale={scale}
            onPreview={setPreview}
            onCommit={trimUpdate => {
              void dispatch({ type: 'trim', clipId: clip.id, ...trimUpdate })
            }}
          />
        ))}
    </div>
  )
})
