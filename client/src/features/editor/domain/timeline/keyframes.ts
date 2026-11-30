import type { Keyframe } from '../../state/model.ts'

function applyEasing(t: number, easing?: Keyframe['easing']): number {
  const x = Math.max(0, Math.min(1, t))
  switch (easing) {
    case 'ease-in':
      return x * x
    case 'ease-out':
      return 1 - (1 - x) * (1 - x)
    case 'ease-in-out':
      return x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2
    default:
      return x
  }
}

/**
 * Evaluates an ordered keyframe list at a clip-local frame.
 */
export function evaluateKeyframes(
  keyframes: Keyframe[] | undefined,
  localFrame: number,
  defaultValue: number,
): number {
  if (!keyframes || keyframes.length === 0) return defaultValue
  const sorted = [...keyframes].sort((a, b) => a.frame - b.frame)
  if (localFrame <= sorted[0].frame) return sorted[0].value
  if (localFrame >= sorted[sorted.length - 1].frame) return sorted[sorted.length - 1].value

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i]
    const b = sorted[i + 1]
    if (localFrame >= a.frame && localFrame <= b.frame) {
      const span = b.frame - a.frame
      if (span <= 0) return b.value
      const t = applyEasing((localFrame - a.frame) / span, a.easing)
      return a.value + (b.value - a.value) * t
    }
  }
  return defaultValue
}
