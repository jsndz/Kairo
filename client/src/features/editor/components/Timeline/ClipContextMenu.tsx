import { useEffect } from 'react'
import { AudioLines, Copy, Lock, LockOpen, Scissors, Trash2 } from 'lucide-react'
import { useEditor } from '../../state/store.ts'
import type { Clip } from '../../state/model.ts'

export function ClipContextMenu({
  clip,
  x,
  y,
  playheadFrame,
  onClose,
}: {
  clip: Clip
  x: number
  y: number
  playheadFrame: number
  onClose: () => void
}) {
  const asset = useEditor(state => (clip.mediaId ? state.project.assets[clip.mediaId] : undefined))
  const owner = useEditor(state => state.owners[clip.id])
  const ownershipState = useEditor(state => state.ownershipStates[clip.id])
  const myClientId = useEditor(state => state.myClientId)
  const split = useEditor(state => state.split)
  const duplicateSelected = useEditor(state => state.duplicateSelected)
  const copySelected = useEditor(state => state.copySelected)
  const detachAudio = useEditor(state => state.detachAudio)
  const preserveClip = useEditor(state => state.preserveClip)
  const rippleDelete = useEditor(state => state.rippleDelete)
  const remove = useEditor(state => state.remove)

  const canSplit = playheadFrame > clip.at && playheadFrame < clip.at + clip.length
  const canPreserve = !owner || (myClientId && owner === myClientId)
  const isPreserved = Boolean(ownershipState?.preserved)

  useEffect(() => {
    const close = () => onClose()
    window.addEventListener('click', close)
    window.addEventListener('contextmenu', close)
    return () => {
      window.removeEventListener('click', close)
      window.removeEventListener('contextmenu', close)
    }
  }, [onClose])

  return (
    <div
      role="menu"
      aria-label="Clip actions"
      style={{
        position: 'fixed',
        top: Math.min(y, window.innerHeight - 240),
        left: Math.min(x, window.innerWidth - 210),
        zIndex: 50,
        minWidth: 196,
        backgroundColor: 'var(--canvas-card)',
        border: '1px solid var(--canvas-mid)',
        borderRadius: 6,
        padding: 4,
        boxShadow: '0 10px 28px rgba(0, 0, 0, 0.55)',
        display: 'grid',
        gap: 2,
      }}
      onClick={e => e.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        disabled={!canSplit}
        onClick={() => {
          split(playheadFrame)
          onClose()
        }}
      >
        <Scissors size={13} />
        <span>Split at Playhead</span>
        <kbd>S</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        onClick={() => {
          copySelected()
          onClose()
        }}
      >
        <Copy size={13} />
        <span>Copy</span>
        <kbd>Ctrl+C</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        onClick={() => {
          duplicateSelected()
          onClose()
        }}
      >
        <Copy size={13} />
        <span>Duplicate</span>
        <kbd>Ctrl+D</kbd>
      </button>
      {asset?.kind === 'video' && clip.volume > 0 && (
        <button
          type="button"
          role="menuitem"
          className="context-menu-item"
          onClick={() => {
            detachAudio()
            onClose()
          }}
        >
          <AudioLines size={13} />
          <span>Detach Audio</span>
          <kbd>Ctrl+⇧+A</kbd>
        </button>
      )}
      {canPreserve && (
        <button
          type="button"
          role="menuitem"
          className="context-menu-item"
          onClick={() => {
            preserveClip(clip.id, !isPreserved)
            onClose()
          }}
        >
          {isPreserved ? <LockOpen size={13} /> : <Lock size={13} />}
          <span>{isPreserved ? 'Release Lock' : 'Preserve Clip'}</span>
        </button>
      )}
      <div style={{ height: 1, backgroundColor: 'var(--edge)', margin: '2px 0' }} />
      <button
        type="button"
        role="menuitem"
        className="context-menu-item"
        onClick={() => {
          rippleDelete()
          onClose()
        }}
      >
        <Trash2 size={13} />
        <span>Ripple Delete</span>
        <kbd>⇧+Del</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        className="context-menu-item danger"
        onClick={() => {
          remove()
          onClose()
        }}
      >
        <Trash2 size={13} />
        <span>Delete</span>
        <kbd>Del</kbd>
      </button>
    </div>
  )
}
