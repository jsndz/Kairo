import {
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { trackKind, type Clip, type Track } from '../state/model.ts'
import { useEditor } from '../state/store.ts'
import { calculateDragTarget, hasTrackOverlap } from '../domain/timeline/drag.ts'
import { collectSnapPoints, findSnapFrame } from '../domain/timeline/snap.ts'

export function isTrackCompatible(clip: Clip, targetTrack: Track, assetKind?: string): boolean {
  if (targetTrack.locked) return false
  if (clip.kind === 'text') return targetTrack.kind === 'video'
  if (clip.kind === 'subtitle') return targetTrack.kind === 'subtitle' || targetTrack.kind === 'video'
  if (assetKind === 'video') return targetTrack.kind === 'video' || targetTrack.kind === 'audio'
  if (assetKind === 'image') return targetTrack.kind === 'video'
  if (assetKind === 'audio') return targetTrack.kind === 'audio'
  return trackKind((assetKind as 'video' | 'audio' | 'image') ?? 'video') === targetTrack.kind
}

export function useTimelineDrag({
  clips,
  tracks,
  scale,
  getPlayheadFrame,
  scrollContainerRef,
  onMoveClip,
}: {
  clips: Clip[]
  tracks: Track[]
  scale: number
  getPlayheadFrame: () => number
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>
  onMoveClip: (clipId: string, trackId: string, at: number) => void
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor),
  )

  function detectTargetTrack(
    clip: Clip,
    deltaX: number,
    deltaY: number,
    activatorEvent?: Event,
  ): { trackId: string; createNewKind?: Track['kind']; compatible: boolean } {
    const assets = useEditor.getState().project.assets
    const assetKind = clip.mediaId ? assets[clip.mediaId]?.kind : undefined
    const neededKind: Track['kind'] =
      clip.kind === 'subtitle' ? 'subtitle' : assetKind === 'audio' ? 'audio' : 'video'

    if (activatorEvent instanceof PointerEvent) {
      const px = activatorEvent.clientX + deltaX
      const py = activatorEvent.clientY + deltaY
      const els = document.elementsFromPoint(px, py)
      const laneEl = els.find(el => el instanceof HTMLElement && el.dataset.trackId) as HTMLElement | undefined
      if (laneEl?.dataset.trackId) {
        const targetTrack = tracks.find(t => t.id === laneEl.dataset.trackId)
        if (targetTrack) {
          return {
            trackId: targetTrack.id,
            compatible: isTrackCompatible(clip, targetTrack, assetKind),
          }
        }
      }
      const newZone = els.find(el => el instanceof HTMLElement && el.classList.contains('new-track-dropzone'))
      if (newZone) {
        return { trackId: '__new__', createNewKind: neededKind, compatible: true }
      }
    }

    const startIdx = tracks.findIndex(t => t.id === clip.trackId)
    if (startIdx < 0) return { trackId: clip.trackId, compatible: true }
    const laneStep = 55
    const idxOffset = Math.round(deltaY / laneStep)
    const nextIdx = startIdx + idxOffset

    if (nextIdx >= tracks.length) {
      return { trackId: '__new__', createNewKind: neededKind, compatible: true }
    }
    const clampedIdx = Math.max(0, Math.min(tracks.length - 1, nextIdx))
    const targetTrack = tracks[clampedIdx]
    return {
      trackId: targetTrack.id,
      compatible: isTrackCompatible(clip, targetTrack, assetKind),
    }
  }

  function computeSnappedTarget(clip: Clip, deltaX: number, deltaY: number, activatorEvent?: Event) {
    const { snapEnabled, selectedIds, project } = useEditor.getState()
    const rawAt = calculateDragTarget(clip.at, deltaX, scale, clip.length)
    const exclude = new Set(selectedIds.includes(clip.id) ? selectedIds : [clip.id])
    let at = rawAt
    let guideFrame: number | null = null

    if (snapEnabled) {
      const snapPoints = collectSnapPoints(clips, exclude, getPlayheadFrame(), project.markers)
      const threshold = Math.max(1, Math.round(8 / scale))
      const snapped = findSnapFrame(rawAt, clip.length, snapPoints, threshold)
      at = snapped.frame
      guideFrame = snapped.guideFrame
    }

    const { trackId, createNewKind, compatible } = detectTargetTrack(clip, deltaX, deltaY, activatorEvent)
    const testClip = createNewKind ? clip : { ...clip, trackId }
    const overlap = !createNewKind && hasTrackOverlap(clips, testClip, at, exclude)
    return { at, trackId, createNewKind, guideFrame, invalid: !compatible || overlap }
  }

  function handleDragStart(event: DragStartEvent) {
    const clipId = String(event.active.id)
    const { owners, myClientId, claimClips, selectedIds } = useEditor.getState()
    const ids = selectedIds.includes(clipId) ? selectedIds : [clipId]
    const unclaimed = ids.filter(id => !owners[id])
    if (unclaimed.length && myClientId) {
      void claimClips(unclaimed)
    }
  }

  function handleDragMove(event: DragMoveEvent) {
    const clip = clips.find(item => item.id === event.active.id)
    if (!clip) return

    // Auto-scroll timeline horizontally near edges
    const scroller = scrollContainerRef?.current
    if (scroller && event.activatorEvent instanceof PointerEvent) {
      const rect = scroller.getBoundingClientRect()
      const pointerX = event.activatorEvent.clientX + event.delta.x
      if (pointerX > rect.right - 40) scroller.scrollLeft += 16
      else if (pointerX < rect.left + 40) scroller.scrollLeft -= 16
    }

    const { at, trackId, guideFrame, invalid } = computeSnappedTarget(clip, event.delta.x, event.delta.y, event.activatorEvent)
    const store = useEditor.getState()
    store.setSnapGuideFrame(guideFrame)
    store.setDragFeedback({ clipId: clip.id, trackId, at, invalid })
  }

  function handleDragEnd(event: DragEndEvent) {
    const { setSnapGuideFrame, setDragFeedback, setNotice, selectedIds, dispatch } = useEditor.getState()
    setSnapGuideFrame(null)
    setDragFeedback(null)

    const clip = clips.find(item => item.id === event.active.id)
    if (!clip || (!event.delta.x && !event.delta.y)) return

    const { at, trackId, createNewKind, invalid } = computeSnappedTarget(clip, event.delta.x, event.delta.y, event.activatorEvent)
    if (invalid) {
      setNotice('Invalid drop location: track is locked, incompatible, or overlaps another clip.')
      return
    }

    if (createNewKind) {
      const newTrackId = crypto.randomUUID()
      void (async () => {
        const ok = await dispatch({ type: 'add-track', trackId: newTrackId, kind: createNewKind })
        if (ok) {
          onMoveClip(clip.id, newTrackId, at)
        }
      })()
      return
    }

    const deltaFrames = at - clip.at
    if (deltaFrames === 0 && trackId === clip.trackId) return

    const groupIds = selectedIds.includes(clip.id) && selectedIds.length > 1 ? selectedIds : [clip.id]
    for (const id of groupIds) {
      const target = clips.find(c => c.id === id)
      if (!target) continue
      const nextAt = Math.max(0, target.at + deltaFrames)
      const destTrack = id === clip.id ? trackId : target.trackId
      onMoveClip(target.id, destTrack, nextAt)
    }
  }

  return {
    sensors,
    handleDragStart,
    handleDragMove,
    handleDragEnd,
  }
}
