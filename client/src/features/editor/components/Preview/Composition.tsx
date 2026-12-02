import { useMemo, type CSSProperties } from 'react'
import { AbsoluteFill, Html5Audio, Html5Video, Sequence, Img, useCurrentFrame, useVideoConfig } from 'remotion'
import { FPS, type Clip, type ColorGrade, type Media, type Track } from '../../state/model.ts'
import { useEditor } from '../../state/store.ts'
import { orderCompositionClips } from '../../domain/timeline/composition.ts'
import { evaluateKeyframes } from '../../domain/timeline/keyframes.ts'

export type PreviewInput = {
  clips: Clip[]
  tracks: Track[]
  media: Media[]
  useProxyMedia?: boolean
  onMediaError: (src: string) => void
}

function effectiveClipVolume(clip: Clip, localFrame: number, trackMuted: boolean): number {
  if (trackMuted) return 0
  let gain = evaluateKeyframes(clip.keyframes?.volume, localFrame, clip.volume)
  if (clip.fadeIn && clip.fadeIn > 0 && localFrame < clip.fadeIn) {
    gain *= Math.max(0, localFrame / clip.fadeIn)
  }
  if (clip.fadeOut && clip.fadeOut > 0) {
    const remaining = clip.length - localFrame
    if (remaining < clip.fadeOut) {
      gain *= Math.max(0, remaining / clip.fadeOut)
    }
  }
  return Math.max(0, Math.min(1, gain))
}

function buildColorFilter(color?: ColorGrade): string | undefined {
  if (!color) return undefined
  const parts: string[] = []
  if (color.brightness && color.brightness !== 0) parts.push(`brightness(${1 + color.brightness})`)
  if (color.contrast && color.contrast !== 1) parts.push(`contrast(${color.contrast})`)
  if (color.saturation !== undefined && color.saturation !== 1) parts.push(`saturate(${color.saturation})`)
  if (color.preset === 'bw') parts.push('grayscale(1)')
  if (color.preset === 'warm') parts.push('sepia(0.25) saturate(1.15)')
  if (color.preset === 'cool') parts.push('hue-rotate(15deg) saturate(0.9)')
  if (color.preset === 'vintage') parts.push('sepia(0.4) contrast(0.95)')
  return parts.length ? parts.join(' ') : undefined
}

function transitionStyle(
  clip: Clip,
  localFrame: number,
): { opacityMul: number; brightnessMul: number; extraTransform: string; clipPath?: string } {
  let opacityMul = 1
  let brightnessMul = 1
  let extraTransform = ''
  let clipPath: string | undefined

  if (clip.transitionIn && clip.transitionIn.durationFrames > 0 && localFrame < clip.transitionIn.durationFrames) {
    const p = Math.max(0, Math.min(1, localFrame / clip.transitionIn.durationFrames))
    if (clip.transitionIn.type === 'crossfade') opacityMul *= p
    if (clip.transitionIn.type === 'fade-black') brightnessMul *= p
    if (clip.transitionIn.type === 'wipe-left') clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`
    if (clip.transitionIn.type === 'wipe-right') clipPath = `inset(0 0 0 ${(1 - p) * 100}%)`
    if (clip.transitionIn.type === 'slide-left') extraTransform = ` translateX(${(1 - p) * 100}%)`
  }
  if (clip.transitionOut && clip.transitionOut.durationFrames > 0) {
    const remaining = clip.length - localFrame
    if (remaining < clip.transitionOut.durationFrames) {
      const p = Math.max(0, Math.min(1, remaining / clip.transitionOut.durationFrames))
      if (clip.transitionOut.type === 'crossfade') opacityMul *= p
      if (clip.transitionOut.type === 'fade-black') brightnessMul *= p
      if (clip.transitionOut.type === 'wipe-left') clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`
      if (clip.transitionOut.type === 'wipe-right') clipPath = `inset(0 0 0 ${(1 - p) * 100}%)`
      if (clip.transitionOut.type === 'slide-left') extraTransform = ` translateX(${-(1 - p) * 100}%)`
    }
  }
  return { opacityMul, brightnessMul, extraTransform, clipPath }
}

function ClipSequenceContent({
  clip,
  asset,
  trackKind,
  trackMuted,
  useProxyMedia,
  onMediaError,
}: {
  clip: Clip
  asset?: Media
  trackKind: Track['kind']
  trackMuted: boolean
  useProxyMedia?: boolean
  onMediaError: (src: string) => void
}) {
  const localFrame = useCurrentFrame()
  const { width: compW, height: compH } = useVideoConfig()
  const live = useEditor(state => (state.liveTransform?.clipId === clip.id ? state.liveTransform : null))
  const scale = live ? live.scale : evaluateKeyframes(clip.keyframes?.scale, localFrame, clip.scale && clip.scale > 0 ? clip.scale : 1)
  const x = live ? live.x : evaluateKeyframes(clip.keyframes?.x, localFrame, clip.x ?? 0)
  const y = live ? live.y : evaluateKeyframes(clip.keyframes?.y, localFrame, clip.y ?? 0)
  const rotation = live ? live.rotation : evaluateKeyframes(clip.keyframes?.rotation, localFrame, clip.rotation ?? 0)
  const baseOpacity = evaluateKeyframes(clip.keyframes?.opacity, localFrame, clip.opacity ?? 1)
  const trans = transitionStyle(clip, localFrame)
  const opacity = Math.max(0, Math.min(1, baseOpacity * trans.opacityMul))

  if (clip.kind === 'text' || clip.kind === 'subtitle') {
    const isSub = clip.kind === 'subtitle'
    const textOpacity =
      trans.brightnessMul < 1 ? Math.max(0, Math.min(1, opacity * trans.brightnessMul)) : opacity
    const textStyle: CSSProperties = {
      position: 'absolute',
      left: `${50 + (x / compW) * 100}%`,
      top: `${(isSub ? 88 : 50) + (y / compH) * 100}%`,
      width: isSub ? '88%' : '52%',
      height: isSub ? 'auto' : '20%',
      transform: `translate(-50%, -50%) scale(${scale}) rotate(${rotation}deg)${trans.extraTransform}`,
      clipPath: trans.clipPath,
      display: 'flex',
      alignItems: 'center',
      justifyContent: clip.text?.align === 'left' ? 'flex-start' : clip.text?.align === 'right' ? 'flex-end' : 'center',
      opacity: live ? 0 : textOpacity,
      pointerEvents: 'none',
    }
    return (
      <div style={textStyle}>
        <span
          style={{
            color: clip.text?.color || '#ffffff',
            backgroundColor: clip.text?.bgColor || (isSub ? 'rgba(0,0,0,0.68)' : 'transparent'),
            fontSize: clip.text?.fontSize || (isSub ? 28 : 48),
            fontWeight: clip.text?.bold ? 700 : 500,
            fontFamily: clip.text?.fontFamily || 'inherit',
            padding: isSub || clip.text?.bgColor ? '6px 14px' : undefined,
            borderRadius: 6,
            textShadow: '0 2px 8px rgba(0,0,0,0.65)',
            whiteSpace: 'pre-wrap',
            textAlign: clip.text?.align || 'center',
          }}
        >
          {clip.text?.text || ''}
        </span>
      </div>
    )
  }

  if (!asset) return null
  const volume = effectiveClipVolume(clip, localFrame, trackMuted)
  const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
  const src = useProxyMedia && asset.proxySrc ? asset.proxySrc : asset.src

  if (asset.kind === 'audio' || trackKind === 'audio') {
    return (
      <Html5Audio
        key={src}
        src={src}
        trimBefore={clip.offset}
        volume={volume}
        playbackRate={speed}
        pauseWhenBuffering
        onError={() => onMediaError(src)}
      />
    )
  }

  const crop = clip.crop
  const cropClipPath =
    crop && (crop.top || crop.right || crop.bottom || crop.left)
      ? `inset(${(crop.top ?? 0) * 100}% ${(crop.right ?? 0) * 100}% ${(crop.bottom ?? 0) * 100}% ${(crop.left ?? 0) * 100}%)`
      : trans.clipPath

  const baseFilter = buildColorFilter(clip.color)
  const filter =
    trans.brightnessMul < 1
      ? [baseFilter, `brightness(${trans.brightnessMul})`].filter(Boolean).join(' ')
      : baseFilter

  const visualStyle: CSSProperties = {
    width: '100%',
    height: '100%',
    objectFit: clip.fitMode || 'contain',
    opacity,
    filter,
    clipPath: cropClipPath,
    transform: `translate(${x}px, ${y}px) scale(${scale}) rotate(${rotation}deg)${trans.extraTransform}`,
  }

  if (asset.kind === 'video') {
    return (
      <Html5Video
        key={src}
        src={src}
        trimBefore={clip.offset}
        volume={volume}
        playbackRate={speed}
        pauseWhenBuffering
        onError={() => onMediaError(src)}
        style={visualStyle}
      />
    )
  }
  return <Img key={src} src={src} onError={() => onMediaError(src)} style={visualStyle} />
}

export function Composition({ clips, tracks, media, useProxyMedia, onMediaError }: PreviewInput) {
  const ordered = useMemo(() => orderCompositionClips(clips, tracks, media), [clips, tracks, media])
  const mediaMap = useMemo(() => new Map(media.map(m => [m.id, m])), [media])
  const trackMap = useMemo(() => new Map(tracks.map(t => [t.id, t])), [tracks])
  const virtualClips = useMemo(
    () => clips.filter(c => c.kind === 'text' || c.kind === 'subtitle'),
    [clips],
  )

  return (
    <AbsoluteFill style={{ backgroundColor: '#050607' }}>
      {ordered.map(({ clip, asset }) => {
        const track = trackMap.get(clip.trackId)
        return (
          <Sequence key={clip.id} from={clip.at} durationInFrames={clip.length} premountFor={FPS}>
            <ClipSequenceContent
              clip={clip}
              asset={mediaMap.get(asset.id) ?? asset}
              trackKind={track?.kind ?? 'video'}
              trackMuted={Boolean(track?.muted)}
              useProxyMedia={useProxyMedia}
              onMediaError={onMediaError}
            />
          </Sequence>
        )
      })}
      {virtualClips.map(clip => {
        const track = trackMap.get(clip.trackId)
        return (
          <Sequence key={clip.id} from={clip.at} durationInFrames={clip.length} premountFor={FPS}>
            <ClipSequenceContent
              clip={clip}
              trackKind={track?.kind ?? 'video'}
              trackMuted={Boolean(track?.muted)}
              onMediaError={onMediaError}
            />
          </Sequence>
        )
      })}
    </AbsoluteFill>
  )
}
