import { create } from 'zustand'
import {
  commitEdit,
  getActiveProjectId,
  getProject,
  projectSocket,
  setActiveProjectId,
  type PeerPresence,
  type ProjectState,
} from '../api/index.ts'
import { emptyProject, MAX_FRAMES, trackKind, type Asset, type Media } from './model'
import type { Edit } from './operations'
import type { OwnershipSlice } from './ownership'
import { buildOwnershipSocketHandlers, createOwnershipSlice } from './ownershipSlice'

type Editor = ProjectState &
  OwnershipSlice & {
    ready: boolean
    connected: boolean
    selected: string | null
    error: string | null
    notice: string | null
    peerPresence: PeerPresence | null
    initialize: (projectId?: string) => Promise<void>
    reset: () => void
    dispatch: (edit: Edit) => Promise<boolean>
    select: (id: string | null) => void
    putAsset: (asset: Asset) => void
    removeAsset: (assetId: string) => void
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
    set({
      ...state,
      ready: true,
      selected: state.project.clips.some(clip => clip.id === selection) ? selection : null,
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
        set({ error: errorMessage(error) })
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
      set({ selected: id, error: null })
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
    add: media => {
      const { project, dispatch } = get()
      const track = project.tracks.find(item => item.kind === trackKind(media.kind))
      if (!track) return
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
      const { selected, owners, myClientId, dispatch } = get()
      if (!selected) return
      const owner = owners[selected]
      if (owner && myClientId && owner !== myClientId) {
        set({ error: 'Cannot split clip owned by peer. Request permission first.' })
        return
      }
      void dispatch({ type: 'split', clipId: selected, frame, rightId: crypto.randomUUID() })
    },
    remove: () => {
      const { selected, owners, myClientId, dispatch } = get()
      if (!selected) return
      const owner = owners[selected]
      if (owner && myClientId && owner !== myClientId) {
        set({ error: 'Cannot delete clip owned by peer. Request permission first.' })
        return
      }
      void dispatch({ type: 'delete', clipId: selected })
    },
    undo: () => runScopedHistory(id => projectSocket.requestUndo(id), 'Undo'),
    redo: () => runScopedHistory(id => projectSocket.requestRedo(id), 'Redo'),
  }
})
