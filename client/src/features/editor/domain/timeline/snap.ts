import { MAX_FRAMES, type Clip } from '../../state/model.ts'

/**
 * Collects sorted unique frame boundaries (0, playhead, and clip start/end frames)
 * excluding any clips currently being moved or trimmed.
 */
export function collectSnapPoints(
  clips: Clip[],
  excludeIds: ReadonlySet<string>,
  playheadFrame?: number,
  markers?: Array<{ frame: number }>,
): number[] {
  const points = new Set<number>([0])
  if (typeof playheadFrame === 'number' && playheadFrame >= 0) {
    points.add(playheadFrame)
  }
  if (markers) {
    for (const m of markers) {
      if (m.frame >= 0) points.add(m.frame)
    }
  }
  for (const clip of clips) {
    if (excludeIds.has(clip.id)) continue
    points.add(clip.at)
    points.add(clip.at + clip.length)
  }
  return Array.from(points).sort((a, b) => a - b)
}

/**
 * Finds the nearest snap target for a clip's start or end edge within `thresholdFrames`.
 */
export function findSnapFrame(
  targetFrame: number,
  clipLength: number,
  snapPoints: number[],
  thresholdFrames: number,
  maxFrames: number = MAX_FRAMES,
): { frame: number; guideFrame: number | null } {
  const clamped = Math.max(0, Math.min(maxFrames - clipLength, targetFrame))
  if (thresholdFrames <= 0 || snapPoints.length === 0) {
    return { frame: clamped, guideFrame: null }
  }

  let bestDist = thresholdFrames + 1
  let bestFrame = clamped
  let guideFrame: number | null = null

  const rightEdge = clamped + clipLength

  for (const pt of snapPoints) {
    const leftDist = Math.abs(clamped - pt)
    if (leftDist < bestDist) {
      bestDist = leftDist
      bestFrame = Math.max(0, Math.min(maxFrames - clipLength, pt))
      guideFrame = pt
    }

    const rightDist = Math.abs(rightEdge - pt)
    if (rightDist < bestDist) {
      const candidate = pt - clipLength
      if (candidate >= 0 && candidate <= maxFrames - clipLength) {
        bestDist = rightDist
        bestFrame = candidate
        guideFrame = pt
      }
    }
  }

  return { frame: bestFrame, guideFrame }
}
