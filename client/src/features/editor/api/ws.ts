import type { Edit } from '../state/operations'
import type { ProjectState } from './client'
import type {
  CursorPos,
  PendingOp,
  PendingPromise,
  SocketHandlers,
  WSInMessage,
  WSOutMessage,
} from './wsTypes.ts'

export * from './wsTypes.ts'

class ProjectSocket {
  private ws: WebSocket | null = null
  private pendingOps = new Map<string, PendingOp>()
  private pendingClaims = new Map<string, PendingPromise<boolean>>()
  private pendingPermissions = new Map<string, PendingPromise<boolean>>()
  private pendingConsensus = new Map<string, PendingPromise<boolean>>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private presenceTimer: ReturnType<typeof setTimeout> | null = null
  private queuedPresence: { cursor?: CursorPos | null; playhead?: number; selected?: string | null } | null = null
  private isExplicitClose = false
  private handlers: SocketHandlers = {}
  public clientId: string | null = null
  public projectId: string | null = null
  public isConnected = false

  setHandlers(handlers: SocketHandlers) {
    this.handlers = { ...this.handlers, ...handlers }
  }

  close() {
    this.isExplicitClose = true
    this.clearTimers()
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    this.isConnected = false
    this.handlers.onConnectionChange?.(false)
    this.cleanupPendingOps(new Error('WebSocket connection closed'))
  }

  connect(projectId?: string) {
    if (projectId !== undefined && projectId !== this.projectId) {
      if (this.ws) this.close()
      this.projectId = projectId
    }

    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return
    }

    if (!this.projectId) return
    this.isExplicitClose = false

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const query = this.clientId ? `?clientId=${encodeURIComponent(this.clientId)}` : ''
    const url = `${protocol}//${window.location.host}/api/projects/${encodeURIComponent(this.projectId)}/ws${query}`

    try {
      this.ws = new WebSocket(url)
    } catch {
      this.scheduleReconnect()
      return
    }

    this.ws.onopen = () => {
      this.isConnected = true
      this.handlers.onConnectionChange?.(true)
      const currentRev = this.handlers.getRevision?.() ?? 0
      if (currentRev > 0) {
        this.send({ type: 'sync_req', last_seen_seq: currentRev })
      }
      this.send({ type: 'presence', playhead: 0 })
    }

    this.ws.onmessage = event => {
      const text = typeof event.data === 'string' ? event.data : ''
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try {
          this.handleMessage(JSON.parse(line) as WSInMessage)
        } catch {
          // Ignore unparseable frames
        }
      }
    }

    this.ws.onclose = event => {
      this.isConnected = false
      this.handlers.onConnectionChange?.(false)
      this.cleanupPendingOps(new Error('Connection lost.'))
      if (!this.isExplicitClose && event.code !== 1008) {
        this.scheduleReconnect()
      }
    }

    this.ws.onerror = () => {
      this.isConnected = false
      this.handlers.onConnectionChange?.(false)
    }
  }

  disconnect() {
    this.isExplicitClose = true
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.ws) {
      this.ws.close()
      this.ws = null
    }
    this.isConnected = false
    this.handlers.onConnectionChange?.(false)
  }

  sendOp(id: string, expectedRevision: number, edit: Edit): Promise<ProjectState> {
    const { type, ...payload } = edit
    return this.requestState(id, 'Operation confirmation timed out.', {
      type: 'op_submit',
      req_id: id,
      op: { id, type, payload, expectedRevision } as unknown as Edit,
      expected_revision: expectedRevision,
    })
  }

  requestUndo(id: string): Promise<ProjectState> {
    return this.requestState(id, 'Undo confirmation timed out.', { type: 'undo_request', req_id: id })
  }

  requestRedo(id: string): Promise<ProjectState> {
    return this.requestState(id, 'Redo confirmation timed out.', { type: 'redo_request', req_id: id })
  }

  claimClips(reqId: string, clipIds: string[], atomic = true): Promise<boolean> {
    return this.enqueueBool(this.pendingClaims, reqId, 5000, clipIds, {
      type: 'claim_request',
      req_id: reqId,
      clip_ids: clipIds,
      atomic,
    })
  }

  releaseClips(clipIds: string[]) {
    this.send({ type: 'release_request', clip_ids: clipIds })
  }

  preserveClip(clipId: string, preserved: boolean) {
    this.send({ type: 'preserve_request', clip_id: clipId, preserved })
  }

  requestPermission(reqId: string, clipId: string): Promise<boolean> {
    return this.enqueueBool(this.pendingPermissions, reqId, 35000, undefined, {
      type: 'permission_request',
      req_id: reqId,
      clip_id: clipId,
    })
  }

  respondPermission(reqId: string, approved: boolean) {
    this.send({ type: 'permission_response', req_id: reqId, approved })
  }

  proposeConsensus(proposalId: string, op: Edit, description: string): Promise<boolean> {
    const { type, ...payload } = op as Record<string, unknown>
    return this.enqueueBool(this.pendingConsensus, proposalId, 35000, undefined, {
      type: 'consensus_propose',
      proposal_id: proposalId,
      op: { id: proposalId, type, payload } as unknown as Edit,
      description,
    })
  }

  voteConsensus(proposalId: string, approved: boolean) {
    this.send({ type: 'consensus_vote', proposal_id: proposalId, approved })
  }

  sendActivity() {
    this.send({ type: 'activity' })
  }

  sendPresence(presence: { cursor?: CursorPos | null; playhead?: number; selected?: string | null }) {
    this.queuedPresence = { ...this.queuedPresence, ...presence }
    if (this.presenceTimer) return

    this.presenceTimer = setTimeout(() => {
      this.presenceTimer = null
      if (this.queuedPresence && this.ws?.readyState === WebSocket.OPEN) {
        this.send({ type: 'presence', ...this.queuedPresence })
        this.queuedPresence = null
      }
    }, 50)
  }

  private requestState(id: string, timeoutMsg: string, msg: WSOutMessage): Promise<ProjectState> {
    return new Promise((resolve, reject) => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return reject(new Error('WebSocket is not connected.'))
      }
      const timer = setTimeout(() => {
        this.pendingOps.delete(id)
        reject(new Error(timeoutMsg))
      }, 10000)
      this.pendingOps.set(id, { resolve, reject, timer })
      this.send(msg)
    })
  }

  private enqueueBool(
    map: Map<string, PendingPromise<boolean>>,
    key: string,
    timeoutMs: number,
    meta: unknown,
    msg: WSOutMessage,
  ): Promise<boolean> {
    return new Promise(resolve => {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return resolve(false)
      const timer = setTimeout(() => {
        map.delete(key)
        resolve(false)
      }, timeoutMs)
      map.set(key, { resolve, timer, meta })
      this.send(msg)
    })
  }

  private send(msg: WSOutMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  private handleMessage(msg: WSInMessage) {
    switch (msg.type) {
      case 'init':
        this.clientId = msg.client_id
        this.handlers.onInitClientId?.(msg.client_id, msg.owners, msg.ownership_states)
        if (msg.state) this.handlers.onState?.(msg.state)
        break

      case 'peer_joined':
        this.handlers.onPeerPresence?.({ clientId: msg.client_id })
        break

      case 'op_ack': {
        const pending = this.pendingOps.get(msg.req_id)
        if (pending) {
          clearTimeout(pending.timer)
          this.pendingOps.delete(msg.req_id)
          if (msg.state) pending.resolve(msg.state)
          else pending.reject(new Error('Missing state in ack'))
        }
        break
      }

      case 'op_error': {
        const pending = this.pendingOps.get(msg.req_id)
        if (pending) {
          clearTimeout(pending.timer)
          this.pendingOps.delete(msg.req_id)
          pending.reject(new Error(msg.message || 'Operation failed.'))
        }
        break
      }

      case 'op_broadcast':
      case 'sync_resp':
        if (msg.state) this.handlers.onState?.(msg.state)
        break

      case 'presence_broadcast':
        this.handlers.onPeerPresence?.({
          clientId: msg.client_id,
          cursor: msg.cursor,
          playhead: msg.playhead,
          selected: msg.selected ?? null,
        })
        break

      case 'peer_left':
        this.handlers.onPeerPresence?.(null)
        break

      case 'asset_updated':
        this.handlers.onAssetUpdated?.(msg.asset)
        break

      case 'asset_deleted':
        this.handlers.onAssetDeleted?.(msg.asset_id)
        break

      case 'claim_ack': {
        const pending = this.pendingClaims.get(msg.req_id)
        if (pending) {
          clearTimeout(pending.timer)
          this.pendingClaims.delete(msg.req_id)
          const requested = (pending.meta as string[]) ?? []
          pending.resolve(requested.every(id => msg.granted?.includes(id)))
        }
        break
      }

      case 'claim_broadcast':
        if (msg.client_id && msg.clip_ids) {
          this.handlers.onClaimBroadcast?.(msg.client_id, msg.clip_ids, msg.ownership_states)
        }
        break

      case 'release_broadcast':
        if (msg.clip_ids) {
          this.handlers.onReleaseBroadcast?.(msg.clip_ids, msg.ownership_states)
        }
        break

      case 'ownership_update':
        if (msg.ownership_states) {
          this.handlers.onOwnershipUpdate?.(msg.ownership_states, msg.owners)
        }
        break

      case 'permission_prompt':
        this.handlers.onPermissionPrompt?.({
          reqId: msg.req_id,
          clipId: msg.clip_id,
          fromClientId: msg.from_client_id,
          timeoutMs: msg.timeout_ms || 30000,
          expiresAt: Date.now() + (msg.timeout_ms || 30000),
        })
        break

      case 'permission_resolved': {
        const pending = this.pendingPermissions.get(msg.req_id)
        if (pending) {
          clearTimeout(pending.timer)
          this.pendingPermissions.delete(msg.req_id)
          pending.resolve(msg.approved)
        }
        this.handlers.onPermissionResolved?.({
          reqId: msg.req_id,
          clipId: msg.clip_id,
          approved: msg.approved,
          newOwner: msg.new_owner,
          code: msg.code,
          message: msg.message,
        })
        break
      }

      case 'consensus_prompt':
        this.handlers.onConsensusPrompt?.({
          proposalId: msg.proposal_id,
          proposerId: msg.proposer_id,
          op: msg.op,
          description: msg.description,
          warning: msg.warning,
          timeoutMs: msg.timeout_ms || 30000,
          expiresAt: Date.now() + (msg.timeout_ms || 30000),
        })
        break

      case 'consensus_resolved': {
        const pending = this.pendingConsensus.get(msg.proposal_id)
        if (pending) {
          clearTimeout(pending.timer)
          this.pendingConsensus.delete(msg.proposal_id)
          pending.resolve(msg.approved)
        }
        this.handlers.onConsensusResolved?.({
          proposalId: msg.proposal_id,
          approved: msg.approved,
          op: msg.op,
          message: msg.message,
        })
        break
      }
    }
  }

  private clearTimers() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.presenceTimer) {
      clearTimeout(this.presenceTimer)
      this.presenceTimer = null
    }
  }

  private cleanupPendingOps(error: Error) {
    for (const [, pending] of this.pendingOps) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pendingOps.clear()
    for (const map of [this.pendingClaims, this.pendingPermissions, this.pendingConsensus]) {
      for (const [, pending] of map) {
        clearTimeout(pending.timer)
        pending.resolve(false)
      }
      map.clear()
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.isExplicitClose) return
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect()
    }, 2000)
  }
}

export const projectSocket = new ProjectSocket()
