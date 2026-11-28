import { projectSocket, type SocketHandlers } from '../api/index.ts'
import type { Asset } from './model'
import type { Edit } from './operations'
import type { OwnershipSlice } from './ownership'

type StoreSliceState = OwnershipSlice & {
  project: { clips: Array<{ id: string; mediaId: string }>; assets: Record<string, Asset> }
  notice: string | null
}

type SetFn<T> = (partial: Partial<T> | ((state: T) => Partial<T>)) => void
type GetFn<T> = () => T

export function createOwnershipSlice<T extends StoreSliceState>(set: SetFn<T>, get: GetFn<T>): OwnershipSlice {
  return {
    owners: {},
    ownershipStates: {},
    myClientId: null,
    incomingPermission: null,
    outgoingPermission: null,
    activeConsensus: null,
    lastProposalAt: 0,

    claimClips: async (clipIds: string[]) => {
      if (!clipIds.length) return true
      return projectSocket.claimClips(crypto.randomUUID(), clipIds, true)
    },
    releaseClips: (clipIds: string[]) => {
      if (!clipIds.length) return
      projectSocket.releaseClips(clipIds)
      set(s => {
        const next = { ...s.owners }
        const nextStates = { ...s.ownershipStates }
        for (const id of clipIds) {
          delete next[id]
          delete nextStates[id]
        }
        return { owners: next, ownershipStates: nextStates } as Partial<T>
      })
    },
    preserveClip: (clipId: string, preserve: boolean) => {
      projectSocket.preserveClip(clipId, preserve)
    },
    requestPermission: async (clipId: string) => {
      const reqId = crypto.randomUUID()
      set({ outgoingPermission: { reqId, clipId } } as Partial<T>)
      const approved = await projectSocket.requestPermission(reqId, clipId)
      set(s => {
        const targetClip = s.project.clips.find(c => c.id === clipId)
        const clipName = targetClip ? s.project.assets[targetClip.mediaId]?.name || 'Clip' : 'Clip'
        return {
          outgoingPermission: s.outgoingPermission?.reqId === reqId ? null : s.outgoingPermission,
          notice: !approved ? `Permission denied: Peer declined your request to edit "${clipName}".` : s.notice,
        } as Partial<T>
      })
      return approved
    },
    respondPermission: (reqId: string, approve: boolean) => {
      projectSocket.respondPermission(reqId, approve)
      set(s => ({
        incomingPermission: s.incomingPermission?.reqId === reqId ? null : s.incomingPermission,
      }) as Partial<T>)
    },
    proposeConsensus: async (op: Edit, description: string) => {
      const now = Date.now()
      const elapsed = now - get().lastProposalAt
      if (elapsed < 5000) {
        const waitSec = Math.ceil((5000 - elapsed) / 1000)
        set({ notice: `Please wait ${waitSec}s before submitting another consensus proposal.` } as Partial<T>)
        return false
      }

      const proposalId = crypto.randomUUID()
      set({
        lastProposalAt: now,
        activeConsensus: {
          proposalId,
          proposerId: get().myClientId || '',
          op,
          description,
          timeoutMs: 30000,
          expiresAt: Date.now() + 30000,
        },
      } as Partial<T>)
      const approved = await projectSocket.proposeConsensus(proposalId, op, description)
      set(s => ({
        activeConsensus: s.activeConsensus?.proposalId === proposalId ? null : s.activeConsensus,
        notice: !approved ? `Consensus rejected: Peer declined the proposal to ${description}.` : s.notice,
      }) as Partial<T>)
      return approved
    },
    voteConsensus: (proposalId: string, approve: boolean) => {
      projectSocket.voteConsensus(proposalId, approve)
      set(s => ({
        activeConsensus: s.activeConsensus?.proposalId === proposalId ? null : s.activeConsensus,
      }) as Partial<T>)
    },
  }
}

export function buildOwnershipSocketHandlers<T extends StoreSliceState>(
  set: SetFn<T>,
): Pick<
  SocketHandlers,
  | 'onInitClientId'
  | 'onClaimBroadcast'
  | 'onReleaseBroadcast'
  | 'onOwnershipUpdate'
  | 'onPermissionPrompt'
  | 'onPermissionResolved'
  | 'onConsensusPrompt'
  | 'onConsensusResolved'
> {
  return {
    onInitClientId: (clientId, initialOwners, initialStates) =>
      set(s => ({
        myClientId: clientId,
        owners: initialOwners ? { ...s.owners, ...initialOwners } : s.owners,
        ownershipStates: initialStates ? { ...s.ownershipStates, ...initialStates } : s.ownershipStates,
      }) as Partial<T>),
    onClaimBroadcast: (clientId, clipIds, states) =>
      set(s => {
        const next = { ...s.owners }
        for (const id of clipIds) next[id] = clientId
        return { owners: next, ownershipStates: states ?? s.ownershipStates } as Partial<T>
      }),
    onReleaseBroadcast: (clipIds, states) =>
      set(s => {
        const next = { ...s.owners }
        const nextStates = states ? { ...states } : { ...s.ownershipStates }
        for (const id of clipIds) {
          delete next[id]
          if (!states) delete nextStates[id]
        }
        return { owners: next, ownershipStates: nextStates } as Partial<T>
      }),
    onOwnershipUpdate: (states, owners) =>
      set(s => ({ ownershipStates: states, owners: owners ?? s.owners }) as Partial<T>),
    onPermissionPrompt: prompt => set({ incomingPermission: prompt } as Partial<T>),
    onPermissionResolved: res =>
      set(s => {
        const wasMyRequest = s.outgoingPermission?.reqId === res.reqId
        const targetClip = s.project.clips.find(c => c.id === res.clipId)
        const clipName = targetClip ? s.project.assets[targetClip.mediaId]?.name || 'Clip' : 'Clip'
        let notice = s.notice
        if (wasMyRequest && !res.approved) {
          notice = res.message
            ? `Permission denied: ${res.message}`
            : `Permission denied: Peer declined your request to edit "${clipName}".`
        } else if (wasMyRequest && res.approved && res.message) {
          notice = res.message
        }
        return {
          outgoingPermission: wasMyRequest ? null : s.outgoingPermission,
          incomingPermission: s.incomingPermission?.reqId === res.reqId ? null : s.incomingPermission,
          notice,
        } as Partial<T>
      }),
    onConsensusPrompt: proposal => set({ activeConsensus: proposal } as Partial<T>),
    onConsensusResolved: res =>
      set(s => {
        const wasMyProposal =
          s.activeConsensus?.proposalId === res.proposalId && s.activeConsensus?.proposerId === s.myClientId
        const desc = s.activeConsensus?.description || 'make structural changes'
        let notice = s.notice
        if (wasMyProposal && !res.approved) {
          notice = res.message
            ? `Consensus failed for "${desc}": ${res.message}`
            : `Consensus rejected: Peer declined the proposal to ${desc}.`
        }
        return {
          activeConsensus: s.activeConsensus?.proposalId === res.proposalId ? null : s.activeConsensus,
          notice,
        } as Partial<T>
      }),
  }
}
