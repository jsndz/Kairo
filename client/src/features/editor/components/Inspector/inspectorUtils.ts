import type { Clip } from '../../state/model.ts'
import type { Edit } from '../../state/operations.ts'

export type DispatchFn = (edit: Edit) => Promise<unknown> | void

export function buildClipStyle(
  clip: Clip,
  patch: Partial<Extract<Edit, { type: 'clip-style' }>>,
): Extract<Edit, { type: 'clip-style' }> {
  return {
    type: 'clip-style',
    clipId: clip.id,
    fadeIn: clip.fadeIn ?? 0,
    fadeOut: clip.fadeOut ?? 0,
    opacity: clip.opacity,
    scale: clip.scale ?? 1,
    x: clip.x ?? 0,
    y: clip.y ?? 0,
    speed: clip.speed ?? 1,
    rotation: clip.rotation ?? 0,
    crop: clip.crop,
    fitMode: clip.fitMode,
    color: clip.color,
    text: clip.text,
    keyframes: clip.keyframes,
    transitionIn: clip.transitionIn,
    transitionOut: clip.transitionOut,
    ...patch,
  }
}
