import {
  MAX_FRAMES,
  type Clip,
  type ColorGrade,
  type CropRect,
  type Keyframe,
  type Marker,
  type TextOverlay,
  type Transition,
} from './model.ts'

export type Edit =
  | { type: 'add'; clip: Clip }
  | { type: 'move'; clipId: string; trackId: string; at: number }
  | { type: 'trim'; clipId: string; at: number; offset: number; length: number }
  | { type: 'split'; clipId: string; frame: number; rightId: string }
  | { type: 'delete'; clipId: string }
  | { type: 'ripple-delete'; clipId: string }
  | { type: 'ripple-restore'; clip: Clip }
  | { type: 'volume'; clipId: string; volume: number }
  | {
      type: 'clip-style'
      clipId: string
      fadeIn?: number
      fadeOut?: number
      opacity?: number
      scale?: number
      x?: number
      y?: number
      speed?: number
      rotation?: number
      crop?: CropRect
      fitMode?: 'contain' | 'cover' | 'fill'
      color?: ColorGrade
      text?: TextOverlay
      keyframes?: Record<string, Keyframe[]>
      transitionIn?: Transition
      transitionOut?: Transition
    }
  | { type: 'add-track'; trackId: string; kind?: 'video' | 'audio' | 'subtitle' }
  | { type: 'delete-track'; trackId: string }
  | { type: 'track-state'; trackId: string; muted: boolean; locked: boolean }
  | { type: 'rename-track'; trackId: string; name: string }
  | { type: 'reorder-tracks'; trackIds: string[] }
  | { type: 'canvas-size'; width: number; height: number }
  | { type: 'add-marker'; marker: Marker }
  | { type: 'delete-marker'; markerId: string }
  | { type: 'rename'; name: string }
  | { type: 'reset' }
  | { type: 'relink'; mediaId: string; replacementId: string }

export function edgeTrim(clip: Clip, sourceFrames: number, edge: 'left' | 'right', delta: number) {
  if (edge === 'left') {
    const shift = Math.max(-Math.min(clip.at, clip.offset), Math.min(clip.length - 1, delta))
    return { at: clip.at + shift, offset: clip.offset + shift, length: clip.length - shift }
  }
  return {
    at: clip.at,
    offset: clip.offset,
    length: Math.max(1, Math.min(sourceFrames - clip.offset, MAX_FRAMES - clip.at, clip.length + delta)),
  }
}
