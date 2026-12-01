import { create } from 'zustand'
import {
  commitEdit,
  deleteAsset as deleteAssetApi,
  getActiveProjectId,
  getProject,
  projectSocket,
  setActiveProjectId,
  type PeerPresence,
  type ProjectState,
} from '../api/index.ts'
import { emptyProject, FPS, MAX_FRAMES, trackKind, type Asset, type Clip, type Media, type TextOverlay } from './model'
import { parseSRT } from '../domain/timeline/subtitles.ts'
import type { Edit } from './operations'
import type { OwnershipSlice } from './ownership'
import { buildOwnershipSocketHandlers, createOwnershipSlice } from './ownershipSlice'

type Editor = ProjectState &
  OwnershipSlice & {
    ready: boolean
    connected: boolean
    selected: string | null
    selectedIds: string[]
    snapEnabled: boolean
    snapGuideFrame: number | null
    dragFeedback: { clipId: string; trackId: string; at: number; invalid: boolean } | null
    liveTransform: { clipId: string; x: number; y: number; scale: number; rotation: number } | null
    clipboard: Clip[]
    rangeIn: number | null
    rangeOut: number | null
    useProxyMedia: boolean
    error: string | null
    notice: string | null
    peerPresence: PeerPresence | null
    initialize: (projectId?: string) => Promise<void>
    reset: () => void
    dispatch: (edit: Edit) => Promise<boolean>
    select: (id: string | null) => void
    selectIds: (ids: string[]) => void
    toggleSelect: (id: string, additive: boolean) => void
    toggleSnap: () => void
    setSnapGuideFrame: (frame: number | null) => void
    setDragFeedback: (feedback: { clipId: string; trackId: string; at: number; invalid: boolean } | null) => void
    setLiveTransform: (t: { clipId: string; x: number; y: number; scale: number; rotation: number } | null) => void
    copySelected: () => void
    pasteAt: (frame: number) => void
    duplicateSelected: () => void
    rippleDelete: () => void
    detachAudio: () => void
    setRangeIn: (frame: number | null) => void
    setRangeOut: (frame: number | null) => void
    clearRange: () => void
    toggleProxyMedia: () => void
    setCanvasSize: (width: number, height: number) => void
    addMarker: (frame: number, label?: string) => void
    deleteMarker: (markerId: string) => void
    addTextClip: (frame: number, overlay?: TextOverlay, targetTrackId?: string) => void
    addMediaToTrack: (mediaId: string, trackId: string, frame: number) => void
    importSRT: (srtText: string) => void
    putAsset: (asset: Asset) => void
    removeAsset: (assetId: string) => void
    deleteAsset: (assetId: string) => Promise<void>
    setConnected: (connected: boolean) => void
    setNotice: (notice: string | null) => void
    setPeerPresence: (presence: PeerPresence | null) => void
    adopt: (state: ProjectState, selection?: string | null) => void
    add: (media: Media) => void
    split: (frame: number) => void
    remove: () => void
    undo: () => void
    redo: () => void
  }

let queue: Promise<unknown> = Promise.resolve()
let opening: Promise<void> | undefined
let needsRefresh = false

export function serialize<T>(action: () => Promise<T>): Promise<T> {
  const next = queue.then(action)
  queue = next.catch(() => {})
  return next
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'The request could not be completed.'

export const useEditor = create<Editor>((set, get) => {
  function adopt(state: ProjectState, selection = get().selected) {
    if (get().ready && state.revision < get().revision) return
    const validIds = new Set(state.project.clips.map(clip => clip.id))
    const nextSelected = selection && validIds.has(selection) ? selection : null
    const nextSelectedIds = get().selectedIds.filter(id => validIds.has(id))
    if (nextSelected && !nextSelectedIds.includes(nextSelected)) {
      nextSelectedIds.unshift(nextSelected)
    }
    set({
      ...state,
      ready: true,
      selected: nextSelected,
      selectedIds: nextSelectedIds,
    })
  }

  function runScopedHistory(fn: (reqId: string) => Promise<ProjectState>, errLabel: string) {
    if (!projectSocket.isConnected) {
      set({ error: `${errLabel} requires an active room connection.` })
      return
    }
    void serialize(async () => {
      try {
        adopt(await fn(crypto.randomUUID()))
      } catch (error) {
        const msg = errorMessage(error)
        if (/nothing to (undo|redo)/i.test(msg)) return
        set({ error: msg })
      }
    })
  }

  projectSocket.setHandlers({
    onState: state => adopt(state),
    onPeerPresence: presence => set({ peerPresence: presence }),
    onAssetUpdated: asset => get().putAsset(asset),
    onAssetDeleted: assetId => get().removeAsset(assetId),
    onConnectionChange: connected => set({ connected }),
    getRevision: () => get().revision,
    ...buildOwnershipSocketHandlers(set),
  })

  return {
    id: '',
    revision: 0,
    project: emptyProject(),
    canUndo: false,
    canRedo: false,
    ready: false,
    connected: false,
    selected: null,
    selectedIds: [],
    snapEnabled: true,
    snapGuideFrame: null,
    dragFeedback: null,
    liveTransform: null,
    clipboard: [],
    rangeIn: null,
    rangeOut: null,
    useProxyMedia: false,
    error: null,
    notice: null,
    peerPresence: null,

    ...createOwnershipSlice(set, get),

    adopt,
    setConnected: connected => set({ connected }),
    setNotice: notice => set({ notice }),
    setPeerPresence: peerPresence =>
      set(state => ({
        peerPresence: peerPresence === null ? null : { ...state.peerPresence, ...peerPresence },
      })),
    initialize: (projectId?: string) => {
      if (projectId) setActiveProjectId(projectId)
      const activeId = projectId || getActiveProjectId()
      projectSocket.connect(activeId || undefined)
      if (get().ready && get().id === activeId) return Promise.resolve()
      if (opening) return opening
      set({ error: null, ready: false })
      opening = getProject(activeId || undefined)
        .then(state => adopt(state))
        .catch((error: unknown) => set({ error: errorMessage(error) }))
        .finally(() => {
          opening = undefined
        })
      return opening
    },
    reset: () => {
      projectSocket.close()
      setActiveProjectId('')
      set({
        id: '',
        revision: 0,
        project: emptyProject(),
        canUndo: false,
        canRedo: false,
        ready: false,
        connected: false,
        selected: null,
        error: null,
        notice: null,
        peerPresence: null,
        owners: {},
        ownershipStates: {},
        myClientId: null,
        incomingPermission: null,
        outgoingPermission: null,
        activeConsensus: null,
      })
    },
    dispatch: edit =>
      serialize(async () => {
        if (get().peerPresence) {
          if (edit.type === 'add-track') {
            return get().proposeConsensus(edit, `Add ${edit.kind === 'audio' ? 'Audio' : 'Video'} Track`)
          }
          if (edit.type === 'delete-track') return get().proposeConsensus(edit, 'Delete Track')
          if (edit.type === 'reset') return get().proposeConsensus(edit, 'Reset Timeline')
        }
        const id = crypto.randomUUID()
        try {
          if (!get().ready) return false
          if (!get().connected) {
            set({ error: 'Disconnected from server. Reconnecting…' })
            return false
          }
          if (needsRefresh) {
            adopt(await getProject(get().id))
            needsRefresh = false
          }

          let state: ProjectState
          try {
            state = await projectSocket.sendOp(id, get().revision, edit)
          } catch {
            state = await commitEdit(id, get().revision, edit, get().id)
          }

          const selected =
            edit.type === 'add'
              ? edit.clip.id
              : edit.type === 'split'
                ? edit.rightId
                : edit.type === 'reset'
                  ? null
                  : get().selected
          adopt(state, selected)
          set({ error: null })
          return true
        } catch (error) {
          needsRefresh = true
          try {
            adopt(await getProject(get().id))
            needsRefresh = false
          } catch {
            /* Resync before the next edit. */
          }
          set({ error: errorMessage(error) })
          return false
        }
      }),
    select: id => {
      set({ selected: id, selectedIds: id ? [id] : [], error: null })
    },
    selectIds: ids => {
      set({ selected: ids[0] ?? null, selectedIds: ids, error: null })
    },
    toggleSelect: (id, additive) => {
      if (!additive) {
        set({ selected: id, selectedIds: [id], error: null })
        return
      }
      const current = get().selectedIds
      const exists = current.includes(id)
      const nextIds = exists ? current.filter(item => item !== id) : [...current, id]
      const nextPrimary = exists ? (nextIds[nextIds.length - 1] ?? null) : id
      set({ selected: nextPrimary, selectedIds: nextIds, error: null })
    },
    toggleSnap: () => set(state => ({ snapEnabled: !state.snapEnabled })),
    setSnapGuideFrame: snapGuideFrame => set({ snapGuideFrame }),
    setDragFeedback: dragFeedback => set({ dragFeedback }),
    setLiveTransform: liveTransform => set({ liveTransform }),
    copySelected: () => {
      const { selectedIds, selected, project } = get()
      const ids = selectedIds.length ? selectedIds : selected ? [selected] : []
      if (!ids.length) return
      const copied = project.clips.filter(clip => ids.includes(clip.id))
      if (copied.length) {
        set({ clipboard: copied, notice: `Copied ${copied.length} clip${copied.length > 1 ? 's' : ''}` })
      }
    },
    pasteAt: frame => {
      const { clipboard, project, dispatch } = get()
      if (!clipboard.length) return
      const minAt = clipboard.reduce((min, clip) => Math.min(min, clip.at), clipboard[0].at)
      void (async () => {
        for (const clip of clipboard) {
          const track = project.tracks.find(t => t.id === clip.trackId)
          if (!track || track.locked) continue
          const desiredAt = Math.max(0, Math.min(MAX_FRAMES - clip.length, frame + (clip.at - minAt)))
          const trackEnd = project.clips.reduce(
            (end, c) => (c.trackId === clip.trackId && c.at < desiredAt + clip.length && c.at + c.length > desiredAt ? Math.max(end, c.at + c.length) : end),
            desiredAt,
          )
          if (trackEnd + clip.length <= MAX_FRAMES) {
            await dispatch({
              type: 'add',
              clip: { ...clip, id: crypto.randomUUID(), at: trackEnd },
            })
          }
        }
      })()
    },
    duplicateSelected: () => {
      const { selectedIds, selected, project, dispatch } = get()
      const ids = selectedIds.length ? selectedIds : selected ? [selected] : []
      if (!ids.length) return
      const targets = project.clips.filter(clip => ids.includes(clip.id))
      void (async () => {
        for (const clip of targets) {
          const track = project.tracks.find(t => t.id === clip.trackId)
          if (!track || track.locked) continue
          const afterAt = project.clips.reduce(
            (end, c) => (c.trackId === clip.trackId ? Math.max(end, c.at + c.length) : end),
            clip.at + clip.length,
          )
          if (afterAt + clip.length <= MAX_FRAMES) {
            await dispatch({
              type: 'add',
              clip: { ...clip, id: crypto.randomUUID(), at: afterAt },
            })
          }
        }
      })()
    },
    rippleDelete: () => {
      const { selected, owners, myClientId, dispatch } = get()
      if (!selected) return
      const owner = owners[selected]
      if (owner && myClientId && owner !== myClientId) {
        set({ error: 'Cannot ripple delete clip owned by peer. Request permission first.' })
        return
      }
      void dispatch({ type: 'ripple-delete', clipId: selected })
    },
    detachAudio: () => {
      const { selected, project, owners, myClientId, dispatch } = get()
      if (!selected) return
      const clip = project.clips.find(c => c.id === selected)
      if (!clip) return
      const asset = project.assets[clip.mediaId]
      if (!asset || asset.kind !== 'video') {
        set({ error: 'Select a video clip to detach its audio.' })
        return
      }
      if (clip.volume <= 0) {
        set({ error: 'This clip has no active audio to detach.' })
        return
      }
      const owner = owners[selected]
      if (owner && myClientId && owner !== myClientId) {
        set({ error: 'Cannot detach audio from clip owned by peer.' })
        return
      }
      const audioTrack = project.tracks.find(t => t.kind === 'audio' && !t.locked)
      if (!audioTrack) {
        set({ error: 'Add an unlocked audio track first to detach audio.' })
        return
      }
      void (async () => {
        const ok = await dispatch({ type: 'volume', clipId: clip.id, volume: 0 })
        if (ok) {
          await dispatch({
            type: 'add',
            clip: {
              ...clip,
              id: crypto.randomUUID(),
              trackId: audioTrack.id,
              volume: clip.volume > 0 ? clip.volume : 1,
            },
          })
        }
      })()
    },
    setRangeIn: rangeIn => set({ rangeIn }),
    setRangeOut: rangeOut => set({ rangeOut }),
    clearRange: () => set({ rangeIn: null, rangeOut: null }),
    toggleProxyMedia: () => set(state => ({ useProxyMedia: !state.useProxyMedia })),
    setCanvasSize: (width, height) => {
      void get().dispatch({ type: 'canvas-size', width, height })
    },
    addMarker: (frame, label = 'Marker') => {
      void get().dispatch({
        type: 'add-marker',
        marker: { id: crypto.randomUUID(), frame: Math.max(0, frame), label, color: '#38bdf8' },
      })
    },
    deleteMarker: markerId => {
      void get().dispatch({ type: 'delete-marker', markerId })
    },
    addTextClip: (frame, overlay, targetTrackId) => {
      const { project, dispatch } = get()
      const dur = FPS * 3
      const at = Math.max(0, Math.min(MAX_FRAMES - dur, frame))
      const text = overlay ?? { text: 'Title Text', fontSize: 48, color: '#ffffff', align: 'center', bold: true }

      const hasOverlapAt = (tid: string) =>
        project.clips.some(c => c.trackId === tid && at < c.at + c.length && at + dur > c.at)

      void (async () => {
        let trackId = targetTrackId
        if (trackId) {
          const t = project.tracks.find(tr => tr.id === trackId)
          if (!t || t.kind !== 'video' || t.locked || hasOverlapAt(trackId)) {
            set({ notice: 'Target track is locked, incompatible, or occupied at that time.' })
            return
          }
        } else {
          const freeTrack = project.tracks.find(
            t => t.kind === 'video' && !t.locked && !hasOverlapAt(t.id),
          )
          if (freeTrack) {
            trackId = freeTrack.id
          } else {
            trackId = crypto.randomUUID()
            const ok = await dispatch({ type: 'add-track', trackId, kind: 'video' })
            if (!ok) return
          }
        }

        await dispatch({
          type: 'add',
          clip: {
            id: crypto.randomUUID(),
            kind: 'text',
            trackId,
            mediaId: '',
            at,
            offset: 0,
            length: dur,
            volume: 0,
            text,
          },
        })
      })()
    },
    addMediaToTrack: (mediaId, trackId, frame) => {
      const { project, dispatch } = get()
      const asset = project.assets[mediaId]
      const track = project.tracks.find(t => t.id === trackId)
      if (!asset || !track || track.locked) {
        set({ notice: 'Target track is locked or unavailable.' })
        return
      }
      const compatible =
        track.kind === trackKind(asset.kind) || (asset.kind === 'video' && track.kind === 'audio')
      if (!compatible) {
        set({ notice: `Cannot place ${asset.kind} on a ${track.kind} track.` })
        return
      }
      const at = Math.max(0, Math.min(MAX_FRAMES - 1, frame))
      const length = Math.min(asset.frames, MAX_FRAMES - at)
      const overlaps = project.clips.some(
        c => c.trackId === trackId && at < c.at + c.length && at + length > c.at,
      )
      if (overlaps) {
        set({ notice: 'Clips on the same track cannot overlap.' })
        return
      }
      void dispatch({
        type: 'add',
        clip: {
          id: crypto.randomUUID(),
          trackId,
          mediaId: asset.id,
          at,
          offset: 0,
          length,
          volume: track.kind === 'audio' && asset.kind === 'video' ? 1 : 1,
        },
      })
    },
    importSRT: srtText => {
      const cues = parseSRT(srtText, FPS)
      if (!cues.length) {
        set({ notice: 'No valid subtitle cues found in SRT/VTT file.' })
        return
      }
      const { project, dispatch } = get()
      void (async () => {
        let subTrack = project.tracks.find(t => t.kind === 'subtitle' && !t.locked)
        if (!subTrack) {
          const trackId = crypto.randomUUID()
          const ok = await dispatch({ type: 'add-track', trackId, kind: 'subtitle' })
          if (!ok) return
          subTrack = { id: trackId, kind: 'subtitle' }
        }
        for (const cue of cues) {
          const length = Math.max(1, Math.min(cue.endFrame - cue.startFrame, MAX_FRAMES - cue.startFrame))
          await dispatch({
            type: 'add',
            clip: {
              id: crypto.randomUUID(),
              kind: 'subtitle',
              trackId: subTrack.id,
              mediaId: '',
              at: cue.startFrame,
              offset: 0,
              length,
              volume: 0,
              text: { text: cue.text, fontSize: 28, color: '#ffffff', bgColor: 'rgba(0,0,0,0.65)', align: 'center' },
            },
          })
        }
        set({ notice: `Imported ${cues.length} subtitle cues.` })
      })()
    },
    putAsset: asset =>
      set(({ project }) => ({
        project: { ...project, assets: { ...project.assets, [asset.id]: asset } },
      })),
    removeAsset: assetId =>
      set(({ project }) => {
        const assets = { ...project.assets }
        delete assets[assetId]
        return { project: { ...project, assets } }
      }),
    deleteAsset: async assetId => {
      const { project, dispatch, removeAsset } = get()
      const referencingClips = project.clips.filter(c => c.mediaId === assetId)
      for (const clip of referencingClips) {
        await dispatch({ type: 'delete', clipId: clip.id })
      }
      await deleteAssetApi(assetId)
      removeAsset(assetId)
    },
    add: media => {
      const { project, dispatch } = get()
      const track = project.tracks.find(item => item.kind === trackKind(media.kind) && !item.locked)
      if (!track) {
        set({ notice: 'All matching tracks are locked.' })
        return
      }
      const at = project.clips.reduce(
        (end, clip) => (clip.trackId === track.id ? Math.max(end, clip.at + clip.length) : end),
        0,
      )
      void dispatch({
        type: 'add',
        clip: {
          id: crypto.randomUUID(),
          trackId: track.id,
          mediaId: media.id,
          at,
          offset: 0,
          length: Math.min(media.frames, MAX_FRAMES - at),
          volume: 1,
        },
      })
    },
    split: frame => {
      const { selected, project, owners, myClientId, dispatch } = get()
      if (!selected) return
      const clip = project.clips.find(c => c.id === selected)
      if (!clip || frame <= clip.at || frame >= clip.at + clip.length) return
      const track = project.tracks.find(t => t.id === clip.trackId)
      if (track?.locked) return
      const owner = owners[selected]
      if (owner && myClientId && owner !== myClientId) {
        set({ error: 'Cannot split clip owned by peer. Request permission first.' })
        return
      }
      void dispatch({ type: 'split', clipId: selected, frame, rightId: crypto.randomUUID() })
    },
    remove: () => {
      const { selected, selectedIds, owners, myClientId, dispatch } = get()
      const ids = selectedIds.length ? selectedIds : selected ? [selected] : []
      if (!ids.length) return
      for (const id of ids) {
        const owner = owners[id]
        if (owner && myClientId && owner !== myClientId) {
          set({ error: 'Cannot delete clip owned by peer. Request permission first.' })
          return
        }
      }
      void (async () => {
        for (const id of ids) {
          await dispatch({ type: 'delete', clipId: id })
        }
      })()
    },
    undo: () => {
      if (!get().canUndo) return
      runScopedHistory(id => projectSocket.requestUndo(id), 'Undo')
    },
    redo: () => {
      if (!get().canRedo) return
      runScopedHistory(id => projectSocket.requestRedo(id), 'Redo')
    },
  }
})
