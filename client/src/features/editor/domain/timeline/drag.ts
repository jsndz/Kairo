import { MAX_FRAMES, type Clip } from '../../state/model.ts'

/**
 * Checks if placing a clip at `nextAt` overlaps any other clip on the same track.
 */
export function hasTrackOverlap(
  clips: Clip[],
  movingClip: Clip,
  nextAt: number,
  excludeIds: ReadonlySet<string> = new Set([movingClip.id]),
): boolean {
  const nextEnd = nextAt + movingClip.length
  return clips.some(
    other =>
      other.trackId === movingClip.trackId &&
      !excludeIds.has(other.id) &&
      nextAt < other.at + other.length &&
      nextEnd > other.at,
  )
}

/**
 * Calculates the target start frame (`at`) for a clip drag, clamped within timeline boundaries.
 */
export function calculateDragTarget(
  initialAt: number,
  deltaX: number,
  scale: number,
  clipLength: number,
  maxFrames: number = MAX_FRAMES,
): number {
  return Math.max(0, Math.min(maxFrames - clipLength, Math.round(initialAt + deltaX / scale)))
}

/**
 * Computes constrained horizontal transform offset preventing a clip from moving left of frame 0.
 */
export function calculateDragTransformX(initialAt: number, scale: number, transformX: number): number {
  return Math.max(-initialAt * scale, transformX)
}
