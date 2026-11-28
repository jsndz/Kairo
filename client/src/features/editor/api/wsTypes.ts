import type { Asset } from '../state/model'
import type { Edit } from '../state/operations'
import type { ConsensusProposal, OwnershipStateMap, PermissionRequest } from '../state/ownership'
import type { ProjectState } from './client'

export type CursorPos = { x: number; y: number }

export type PeerPresence = {
  clientId: string
  cursor?: CursorPos | null
  playhead?: number
  selected?: string | null
}

export type WSInMessage =
  | {
      type: 'init'
      client_id: string
      current_seq: number
      state?: ProjectState
      owners?: Record<string, string>
      ownership_states?: OwnershipStateMap
    }
  | { type: 'peer_joined'; client_id: string }
  | { type: 'peer_left'; client_id: string }
  | { type: 'op_ack'; req_id: string; seq: number; status: 'ok'; state?: ProjectState }
  | { type: 'op_broadcast'; seq: number; op?: Edit; author?: string; state?: ProjectState }
  | {
      type: 'op_error'
      req_id: string
      code: 'conflict' | 'invalid' | 'rate_limited'
      current_seq?: number
      message?: string
    }
  | { type: 'presence_broadcast'; client_id: string; cursor?: CursorPos | null; playhead?: number; selected?: string | null }
  | { type: 'asset_updated'; asset: Asset }
  | { type: 'asset_deleted'; asset_id: string }
  | { type: 'sync_resp'; current_seq: number; ops?: unknown[]; state?: ProjectState }
  | { type: 'claim_ack'; req_id: string; granted?: string[]; rejected?: string[] }
  | { type: 'claim_broadcast'; client_id: string; clip_ids?: string[]; ownership_states?: OwnershipStateMap }
  | { type: 'release_broadcast'; clip_ids?: string[]; ownership_states?: OwnershipStateMap }
  | { type: 'ownership_update'; owners?: Record<string, string>; ownership_states?: OwnershipStateMap }
  | { type: 'permission_prompt'; req_id: string; from_client_id: string; clip_id: string; timeout_ms: number }
  | {
      type: 'permission_resolved'
      req_id: string
      clip_id: string
      approved: boolean
      new_owner?: string | null
      code?: string
      message?: string
    }
  | {
      type: 'consensus_prompt'
      proposal_id: string
      proposer_id: string
      op: Edit
      description: string
      warning?: string
      timeout_ms: number
    }
  | { type: 'consensus_resolved'; proposal_id: string; approved: boolean; op?: Edit; message?: string }

export type WSOutMessage =
  | { type: 'op_submit'; req_id: string; op: Edit; expected_revision: number }
  | { type: 'undo_request'; req_id: string }
  | { type: 'redo_request'; req_id: string }
  | { type: 'presence'; cursor?: CursorPos | null; playhead?: number; selected?: string | null }
  | { type: 'activity' }
  | { type: 'sync_req'; last_seen_seq: number }
  | { type: 'claim_request'; req_id: string; clip_ids: string[]; atomic?: boolean }
  | { type: 'release_request'; clip_ids: string[] }
  | { type: 'preserve_request'; clip_id: string; preserved: boolean }
  | { type: 'permission_request'; req_id: string; clip_id: string }
  | { type: 'permission_response'; req_id: string; approved: boolean }
  | { type: 'consensus_propose'; proposal_id: string; op: Edit; description: string }
  | { type: 'consensus_vote'; proposal_id: string; approved: boolean }

export type PendingOp = {
  resolve: (state: ProjectState) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export type PendingPromise<T> = {
  resolve: (val: T) => void
  timer: ReturnType<typeof setTimeout>
  meta?: unknown
}

export type SocketHandlers = {
  onState?: (state: ProjectState) => void
  onPeerPresence?: (presence: PeerPresence | null) => void
  onAssetUpdated?: (asset: Asset) => void
  onAssetDeleted?: (assetId: string) => void
  onConnectionChange?: (connected: boolean) => void
  getRevision?: () => number
  onInitClientId?: (clientId: string, owners?: Record<string, string>, ownershipStates?: OwnershipStateMap) => void
  onClaimBroadcast?: (clientId: string, clipIds: string[], ownershipStates?: OwnershipStateMap) => void
  onReleaseBroadcast?: (clipIds: string[], ownershipStates?: OwnershipStateMap) => void
  onOwnershipUpdate?: (ownershipStates: OwnershipStateMap, owners?: Record<string, string>) => void
  onPermissionPrompt?: (prompt: PermissionRequest) => void
  onPermissionResolved?: (res: {
    reqId: string
    clipId: string
    approved: boolean
    newOwner?: string | null
    code?: string
    message?: string
  }) => void
  onConsensusPrompt?: (proposal: ConsensusProposal) => void
  onConsensusResolved?: (res: { proposalId: string; approved: boolean; op?: Edit; message?: string }) => void
}
