export const FPS = 30
export const MAX_FRAMES = FPS * 60 * 60

export type Source = {
  name: string
  kind: 'video' | 'audio' | 'image'
  mime: string
  bytes: number
  frames: number
  duration: number
  width?: number
  height?: number
}
export type Asset = Source & {
  id: string
  status: 'pending' | 'uploading' | 'completed' | 'failed'
  attempt?: string
  proxyKey?: string
  proxyStatus?: 'pending' | 'ready' | 'failed'
}

export type Media = Asset & { src: string; proxySrc?: string; poster?: string }
export type Track = { id: string; kind: 'video' | 'audio' | 'subtitle'; name?: string; muted?: boolean; locked?: boolean }

export type CropRect = { top?: number; right?: number; bottom?: number; left?: number }
export type ColorGrade = {
  brightness?: number
  contrast?: number
  saturation?: number
  preset?: 'none' | 'bw' | 'warm' | 'cool' | 'vintage'
}
export type TextOverlay = {
  text: string
  fontFamily?: string
  fontSize?: number
  color?: string
  bgColor?: string
  align?: 'left' | 'center' | 'right'
  bold?: boolean
}
export type Keyframe = {
  frame: number
  value: number
  easing?: 'linear' | 'ease-in' | 'ease-out' | 'ease-in-out'
}
export type Transition = {
  type: 'crossfade' | 'fade-black' | 'wipe-left' | 'wipe-right' | 'slide-left'
  durationFrames: number
}
export type Marker = {
  id: string
  frame: number
  label: string
  color?: string
}

export type Clip = {
  trackId: string
  id: string
  kind?: 'media' | 'text' | 'subtitle'
  mediaId: string
  at: number
  offset: number
  length: number
  volume: number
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

export type Project = {
  name: string
  width?: number
  height?: number
  tracks: Track[]
  clips: Clip[]
  markers?: Marker[]
  assets: Record<string, Asset>
}
export const VIDEO_TRACK = 'video-1'
export const AUDIO_TRACK = 'audio-1'
export const emptyProject = (name = 'Untitled project'): Project => ({
  name,
  tracks: [
    { id: VIDEO_TRACK, kind: 'video' },
    { id: AUDIO_TRACK, kind: 'audio' },
  ],
  clips: [],
  assets: {},
})

export const duration = (clips: Clip[]) => clips.reduce((end, clip) => Math.max(end, clip.at + clip.length), 1)

export function timecode(frame: number, frames = true) {
  const seconds = Math.floor(frame / FPS)
  const values = [Math.floor(seconds / 60), seconds % 60]
  if (frames) values.push(frame % FPS)
  return values.map(value => String(value).padStart(2, '0')).join(':')
}

export const trackKind = (kind: Source['kind']): Track['kind'] => (kind === 'audio' ? 'audio' : 'video')
