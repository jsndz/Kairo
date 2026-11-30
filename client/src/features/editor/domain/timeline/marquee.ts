import type { Clip, Track } from '../../state/model.ts'

export type MarqueeRect = {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Returns IDs of clips whose timeline bounding boxes intersect the given marquee rectangle.
 */
export function clipsInMarquee(
  clips: Clip[],
  tracks: Track[],
  trackHeights: Record<string, number>,
  defaultTrackHeight: number,
  rulerHeight: number,
  scale: number,
  rect: MarqueeRect,
): string[] {
  const trackTops = new Map<string, { top: number; bottom: number }>()
  let y = rulerHeight
  for (const tr of tracks) {
    const h = trackHeights[tr.id] ?? defaultTrackHeight
    trackTops.set(tr.id, { top: y, bottom: y + h })
    y += h
  }

  const ids: string[] = []
  for (const clip of clips) {
    const lane = trackTops.get(clip.trackId)
    if (!lane) continue
    const cLeft = clip.at * scale
    const cRight = (clip.at + clip.length) * scale
    const intersects = cLeft <= rect.right && cRight >= rect.left && lane.top <= rect.bottom && lane.bottom >= rect.top
    if (intersects) ids.push(clip.id)
  }
  return ids
}
