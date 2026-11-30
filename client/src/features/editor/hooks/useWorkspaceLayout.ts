import { useCallback, useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react'

export type WorkspaceLayout = {
  mediaWidth: number
  inspectorWidth: number
  timelineHeight: number
  mediaCollapsed: boolean
  inspectorCollapsed: boolean
}

export const DEFAULT_WORKSPACE_LAYOUT: WorkspaceLayout = {
  mediaWidth: 280,
  inspectorWidth: 280,
  timelineHeight: 270,
  mediaCollapsed: false,
  inspectorCollapsed: false,
}

const STORAGE_KEY = 'kairo.workspace.v1'

export function clampWorkspaceLayout(
  layout: WorkspaceLayout,
  vw = 1440,
  vh = 900,
  maxContentTimeline?: number,
): WorkspaceLayout {
  const maxSide = Math.max(240, Math.floor(vw * 0.36))
  const viewportMaxTimeline = Math.max(180, Math.floor(vh * 0.58))
  const maxTimeline =
    maxContentTimeline && maxContentTimeline > 0
      ? Math.min(viewportMaxTimeline, maxContentTimeline)
      : viewportMaxTimeline
  const minTimeline = Math.min(140, maxTimeline)
  return {
    mediaWidth: Math.max(220, Math.min(maxSide, layout.mediaWidth)),
    inspectorWidth: Math.max(220, Math.min(maxSide, layout.inspectorWidth)),
    timelineHeight: Math.max(minTimeline, Math.min(maxTimeline, layout.timelineHeight)),
    mediaCollapsed: Boolean(layout.mediaCollapsed),
    inspectorCollapsed: Boolean(layout.inspectorCollapsed),
  }
}

function loadLayout(): WorkspaceLayout {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return DEFAULT_WORKSPACE_LAYOUT
    const parsed = JSON.parse(raw) as Partial<WorkspaceLayout>
    return clampWorkspaceLayout(
      { ...DEFAULT_WORKSPACE_LAYOUT, ...parsed },
      window.innerWidth,
      window.innerHeight,
    )
  } catch {
    return DEFAULT_WORKSPACE_LAYOUT
  }
}

export function useWorkspaceLayout(maxContentTimeline?: number) {
  const [layout, setLayout] = useState<WorkspaceLayout>(() =>
    typeof window === 'undefined' ? DEFAULT_WORKSPACE_LAYOUT : loadLayout(),
  )

  useEffect(() => {
    if (typeof window === 'undefined') return
    setLayout(prev => clampWorkspaceLayout(prev, window.innerWidth, window.innerHeight, maxContentTimeline))
  }, [maxContentTimeline])

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(layout))
    } catch {
      /* Ignore storage quota errors. */
    }
  }, [layout])

  useEffect(() => {
    const onResize = () => {
      setLayout(prev => clampWorkspaceLayout(prev, window.innerWidth, window.innerHeight, maxContentTimeline))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [maxContentTimeline])

  const startResize = useCallback(
    (target: 'media' | 'inspector' | 'timeline') => (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      const startX = event.clientX
      const startY = event.clientY
      const initial = layout

      const onMove = (e: PointerEvent) => {
        const dx = e.clientX - startX
        const dy = e.clientY - startY
        setLayout(prev => {
          const next = { ...prev }
          if (target === 'media') {
            next.mediaCollapsed = false
            next.mediaWidth = initial.mediaWidth + dx
          } else if (target === 'inspector') {
            next.inspectorCollapsed = false
            next.inspectorWidth = initial.inspectorWidth - dx
          } else {
            next.timelineHeight = initial.timelineHeight - dy
          }
          return clampWorkspaceLayout(next, window.innerWidth, window.innerHeight, maxContentTimeline)
        })
      }

      const onUp = () => {
        window.removeEventListener('pointermove', onMove)
        window.removeEventListener('pointerup', onUp)
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
    },
    [layout, maxContentTimeline],
  )

  const resetDivider = useCallback((target: 'media' | 'inspector' | 'timeline') => {
    setLayout(prev => {
      if (target === 'media') return { ...prev, mediaWidth: DEFAULT_WORKSPACE_LAYOUT.mediaWidth, mediaCollapsed: false }
      if (target === 'inspector') return { ...prev, inspectorWidth: DEFAULT_WORKSPACE_LAYOUT.inspectorWidth, inspectorCollapsed: false }
      return clampWorkspaceLayout(
        { ...prev, timelineHeight: DEFAULT_WORKSPACE_LAYOUT.timelineHeight },
        window.innerWidth,
        window.innerHeight,
        maxContentTimeline,
      )
    })
  }, [maxContentTimeline])

  const setMediaCollapsed = useCallback((collapsed: boolean) => {
    setLayout(prev => ({ ...prev, mediaCollapsed: collapsed }))
  }, [])

  const setInspectorCollapsed = useCallback((collapsed: boolean) => {
    setLayout(prev => ({ ...prev, inspectorCollapsed: collapsed }))
  }, [])

  return {
    layout,
    startResize,
    resetDivider,
    setMediaCollapsed,
    setInspectorCollapsed,
  }
}
