import { useEffect } from 'react'
import type { CallbackListener } from '@remotion/player'
import { projectSocket } from '../api/ws.ts'
import type { Playback } from '../state/playback.ts'

export function useTimelinePresence(player: Playback, selected: string | null) {
  useEffect(() => {
    const playhead = player.current?.getCurrentFrame() ?? 0
    projectSocket.sendPresence({ playhead, selected })
  }, [player, selected])

  useEffect(() => {
    const current = player.current
    if (!current) return
    const onFrame: CallbackListener<'frameupdate'> = event => {
      projectSocket.sendPresence({ playhead: event.detail.frame, selected })
    }
    current.addEventListener('frameupdate', onFrame)
    return () => current.removeEventListener('frameupdate', onFrame)
  }, [player, selected])
}
