import { useState, useEffect } from 'react'
import { Plus, LogIn, Clock, Trash2, ArrowUpRight } from 'lucide-react'
import { KairoLogo } from '@/components/KairoLogo'
import { Button } from '@/components/ui/button'
import { createRoom } from '../api/client'
import { getRecentRooms, removeRecentRoom } from '../storage'
import type { RecentRoom } from '../types'

interface LobbyProps {
  onEnterRoom: (roomId: string) => void
}

function extractRoomId(input: string): string {
  const clean = input.trim()
  if (!clean) return ''
  // If user pasted a full URL or hash, e.g. "http://localhost:5173/#/room/xyz" or "#/room/xyz"
  const roomMatch = clean.match(/(?:#\/room\/|#\/project\/|\/room\/)([a-zA-Z0-9_-]+)/)
  if (roomMatch && roomMatch[1]) {
    return roomMatch[1]
  }
  return clean
}

function formatRelativeTime(isoStr: string): string {
  try {
    const d = new Date(isoStr)
    if (isNaN(d.getTime())) return 'Recently'
    const diffMs = Date.now() - d.getTime()
    const diffMins = Math.floor(diffMs / 60000)
    const diffHours = Math.floor(diffMins / 60)
    const diffDays = Math.floor(diffHours / 24)

    if (diffMins < 1) return 'Just now'
    if (diffMins < 60) return `${diffMins}m ago`
    if (diffHours < 24) return `${diffHours}h ago`
    if (diffDays < 7) return `${diffDays}d ago`
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  } catch {
    return 'Recently'
  }
}

export function Lobby({ onEnterRoom }: LobbyProps) {
  const [newRoomName, setNewRoomName] = useState('')
  const [isCreating, setIsCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  const [joinInput, setJoinInput] = useState('')
  const [joinError, setJoinError] = useState<string | null>(null)

  const [recentRooms, setRecentRooms] = useState<RecentRoom[]>([])

  useEffect(() => {
    setRecentRooms(getRecentRooms())
  }, [])

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault()
    setIsCreating(true)
    setCreateError(null)
    try {
      const res = await createRoom(newRoomName.trim() || undefined)
      onEnterRoom(res.roomId)
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create room')
    } finally {
      setIsCreating(false)
    }
  }

  function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault()
    setJoinError(null)
    const id = extractRoomId(joinInput)
    if (!id) {
      setJoinError('Please enter a valid room code or link')
      return
    }
    onEnterRoom(id)
  }

  function handleForgetRoom(roomId: string, e: React.MouseEvent) {
    e.stopPropagation()
    removeRecentRoom(roomId)
    setRecentRooms(prev => prev.filter(r => r.roomId !== roomId))
  }

  return (
    <div className="min-h-dvh bg-canvas text-foreground flex flex-col font-sans">
      {/* Header */}
      <header className="border-b border-hairline bg-canvas">
        <div className="max-w-6xl mx-auto border-x border-hairline px-5 sm:px-8 h-16 flex items-center justify-between">
          <a className="inline-flex items-center gap-2.5 text-2xl font-bold tracking-tight focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring" href={import.meta.env.BASE_URL}>
            <KairoLogo size={24} />
            Kairo
          </a>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-6xl w-full mx-auto border-x border-hairline px-5 sm:px-8 py-9 sm:py-12">
        {/* Hero Section */}
        <div className="mb-8 sm:mb-10">
          <p className="mb-4 flex items-center gap-2.5 font-mono text-xs uppercase tracking-widest text-body">
            <span className="size-1.5 bg-accent-sunset" aria-hidden="true" /> Collaboration rooms
          </p>
          <h1 className="text-4xl font-bold leading-none tracking-[-0.06em] sm:text-6xl">
            Create or join a room<span className="text-accent-sunset">.</span>
          </h1>
          <p className="mt-4 max-w-lg text-sm text-body">
            Each room has its own shared timeline and media. Invite your editing partner with a link.
          </p>
        </div>

        {/* Dual Actions Grid: Create vs Join */}
        <div className="mb-10 grid grid-cols-1 gap-px border border-hairline bg-hairline md:grid-cols-2">
          {/* Create Room Card */}
          <div className="bg-canvas-card p-5 sm:p-8">
            <div>
              <div className="mb-4 flex size-10 items-center justify-center border border-canvas-mid bg-canvas-soft text-accent-sunset-soft">
                <Plus size={24} />
              </div>
              <h2 className="text-xl font-bold text-foreground tracking-tight">Create a Room</h2>
              <p className="text-xs text-body mt-1.5 mb-6">
                Start a private, unlisted editing session. You will be able to share the direct invite link with your peer.
              </p>

              <form onSubmit={handleCreateRoom} className="space-y-4">
                <div>
                  <label htmlFor="create-name" className="block text-xs font-medium text-body mb-1.5">
                    Room Name (Optional)
                  </label>
                  <input
                    id="create-name"
                    type="text"
                    value={newRoomName}
                    onChange={e => setNewRoomName(e.target.value)}
                    placeholder="e.g. Travel Vlog Edit"
                    maxLength={80}
                    disabled={isCreating}
                    className="w-full rounded-sm border border-canvas-mid bg-canvas px-3.5 py-2.5 text-sm text-foreground placeholder:text-body-mid focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>

                {createError && (
                  <p className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm p-2">
                    {createError}
                  </p>
                )}

                <Button
                  type="submit"
                  disabled={isCreating}
                  className="w-full font-semibold h-10 gap-2"
                >
                  <Plus size={16} />
                  <span>{isCreating ? 'Creating Room…' : 'Start New Room'}</span>
                </Button>
              </form>
            </div>
          </div>

          {/* Join Room Card */}
          <div className="bg-canvas-card p-5 sm:p-8">
            <div>
              <div className="mb-4 flex size-10 items-center justify-center border border-canvas-mid bg-canvas-soft text-accent-twilight">
                <LogIn size={22} />
              </div>
              <h2 className="text-xl font-bold text-foreground tracking-tight">Join a Room</h2>
              <p className="text-xs text-body mt-1.5 mb-6">
                Have a Room Code or an invite link from a collaborator? Enter or paste it below to enter the live session.
              </p>

              <form onSubmit={handleJoinRoom} className="space-y-4">
                <div>
                  <label htmlFor="join-code" className="block text-xs font-medium text-body mb-1.5">
                    Room Code or Invite Link
                  </label>
                  <input
                    id="join-code"
                    type="text"
                    value={joinInput}
                    onChange={e => setJoinInput(e.target.value)}
                    placeholder="e.g. room-alpha-99 or paste full URL"
                    className="w-full rounded-sm border border-canvas-mid bg-canvas px-3.5 py-2.5 text-sm text-foreground placeholder:text-body-mid focus:border-ring focus:outline-none focus:ring-1 focus:ring-ring"
                  />
                </div>

                {joinError && (
                  <p className="text-xs text-destructive bg-destructive/10 border border-destructive/30 rounded-sm p-2">
                    {joinError}
                  </p>
                )}

                <Button
                  type="submit"
                  variant="outline"
                  className="w-full font-semibold h-10 gap-2"
                >
                  <LogIn size={16} />
                  <span>Join Session</span>
                </Button>
              </form>
            </div>
          </div>
        </div>

        {/* Recent Rooms (Private to device) */}
        <div className="w-full">
          <div className="flex items-center justify-between mb-4 border-b border-hairline pb-2">
            <div className="flex items-center gap-2">
              <Clock size={16} className="text-body" />
              <h2 className="text-sm font-semibold text-foreground">Recent Rooms on this Device</h2>
            </div>
            <span className="text-xs text-body">Private to this browser</span>
          </div>

          {recentRooms.length === 0 ? (
            <div className="rounded-sm border border-dashed border-hairline bg-canvas-card/30 p-8 text-center">
              <p className="text-xs text-body">
                Rooms you create or join will be remembered here on this device for quick access.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {recentRooms.map(room => (
                <div
                  key={room.roomId}
                  role="button"
                  tabIndex={0}
                  onClick={() => onEnterRoom(room.roomId)}
                  onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      onEnterRoom(room.roomId)
                    }
                  }}
                  className="group flex items-center justify-between rounded-sm border border-hairline bg-canvas-card p-4 text-left cursor-pointer hover:border-ring/50 hover:bg-canvas-soft transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                >
                  <div className="min-w-0 pr-2">
                    <h3 className="text-sm font-semibold text-foreground truncate group-hover:text-accent-twilight">
                      {room.name || 'Collaboration Room'}
                    </h3>
                    <p className="text-xs font-mono text-body-mid truncate mt-0.5">
                      {room.roomId}
                    </p>
                    <span className="text-[11px] text-body-mid mt-1 block">
                      {formatRelativeTime(room.lastVisited)}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 flex-shrink-0">
                    <Button
                      variant="ghost"
                      size="icon"
                      title="Forget this room"
                      onClick={e => handleForgetRoom(room.roomId, e)}
                      className="h-7 w-7 text-body hover:text-destructive hover:bg-destructive/10"
                    >
                      <Trash2 size={13} />
                    </Button>
                    <ArrowUpRight size={15} className="text-accent-twilight group-hover:translate-x-0.5 transition-transform" />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
