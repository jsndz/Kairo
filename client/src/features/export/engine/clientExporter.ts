import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
import { FPS, type Clip, type ColorGrade, type Media, type Track } from '../../editor/state/model.ts'
import { orderCompositionClips } from '../../editor/domain/timeline/composition.ts'
import { evaluateKeyframes } from '../../editor/domain/timeline/keyframes.ts'
import type { ClientExportProgress, ExportSettings } from '../domain/types.ts'
import {
  BITRATE_PRESETS,
  calculateLetterbox,
  isClipActiveAtFrame,
  RESOLUTION_DIMENSIONS,
} from './compositor.ts'
import { detectVideoAcceleration } from './hardware.ts'
import { detectSupportedAudioCodec, renderAndEncodeAudio } from './audioPipeline.ts'

export type ClientExportParams = {
  settings: ExportSettings
  clips: Clip[]
  tracks: Track[]
  media: Media[]
  projectWidth?: number
  projectHeight?: number
  onProgress: (progress: ClientExportProgress) => void
  signal?: AbortSignal
}

type TransitionState = {
  opacityMul: number
  brightnessMul: number
  extraTranslateX: number
  wipeLeftRatio: number
  wipeRightRatio: number
}

function computeTransitionState(clip: Clip, localFrame: number, width: number): TransitionState {
  let opacityMul = 1
  let brightnessMul = 1
  let extraTranslateX = 0
  let wipeLeftRatio = 0
  let wipeRightRatio = 0

  if (clip.transitionIn && clip.transitionIn.durationFrames > 0 && localFrame < clip.transitionIn.durationFrames) {
    const p = Math.max(0, Math.min(1, localFrame / clip.transitionIn.durationFrames))
    if (clip.transitionIn.type === 'crossfade') opacityMul *= p
    if (clip.transitionIn.type === 'fade-black') brightnessMul *= p
    if (clip.transitionIn.type === 'wipe-left') wipeRightRatio = 1 - p
    if (clip.transitionIn.type === 'wipe-right') wipeLeftRatio = 1 - p
    if (clip.transitionIn.type === 'slide-left') extraTranslateX = (1 - p) * width
  }
  if (clip.transitionOut && clip.transitionOut.durationFrames > 0) {
    const remaining = clip.length - localFrame
    if (remaining < clip.transitionOut.durationFrames) {
      const p = Math.max(0, Math.min(1, remaining / clip.transitionOut.durationFrames))
      if (clip.transitionOut.type === 'crossfade') opacityMul *= p
      if (clip.transitionOut.type === 'fade-black') brightnessMul *= p
      if (clip.transitionOut.type === 'wipe-left') wipeRightRatio = 1 - p
      if (clip.transitionOut.type === 'wipe-right') wipeLeftRatio = 1 - p
      if (clip.transitionOut.type === 'slide-left') extraTranslateX = -(1 - p) * width
    }
  }
  return { opacityMul, brightnessMul, extraTranslateX, wipeLeftRatio, wipeRightRatio }
}

function buildCanvasFilter(color: ColorGrade | undefined, brightnessMul: number): string {
  const parts: string[] = []
  if (color?.brightness && color.brightness !== 0) parts.push(`brightness(${1 + color.brightness})`)
  if (color?.contrast && color.contrast !== 1) parts.push(`contrast(${color.contrast})`)
  if (color?.saturation !== undefined && color.saturation !== 1) parts.push(`saturate(${color.saturation})`)
  if (color?.preset === 'bw') parts.push('grayscale(1)')
  if (color?.preset === 'warm') parts.push('sepia(0.25) saturate(1.15)')
  if (color?.preset === 'cool') parts.push('hue-rotate(15deg) saturate(0.9)')
  if (color?.preset === 'vintage') parts.push('sepia(0.4) contrast(0.95)')
  if (brightnessMul < 1) parts.push(`brightness(${brightnessMul})`)
  return parts.length ? parts.join(' ') : 'none'
}

function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  clip: Clip,
  localFrame: number,
  width: number,
  height: number,
  compW: number,
  compH: number,
) {
  const text = clip.text?.text ?? ''
  if (!text) return

  const isSub = clip.kind === 'subtitle'
  const scale = evaluateKeyframes(clip.keyframes?.scale, localFrame, clip.scale && clip.scale > 0 ? clip.scale : 1)
  const x = evaluateKeyframes(clip.keyframes?.x, localFrame, clip.x ?? 0)
  const y = evaluateKeyframes(clip.keyframes?.y, localFrame, clip.y ?? 0)
  const rotation = evaluateKeyframes(clip.keyframes?.rotation, localFrame, clip.rotation ?? 0)
  const baseOpacity = evaluateKeyframes(clip.keyframes?.opacity, localFrame, clip.opacity ?? 1)
  const trans = computeTransitionState(clip, localFrame, width)
  const opacity = Math.max(0, Math.min(1, baseOpacity * trans.opacityMul))
  if (opacity <= 0) return

  const cx = (0.5 + x / compW) * width + trans.extraTranslateX
  const cy = ((isSub ? 0.88 : 0.5) + y / compH) * height
  const boxW = (isSub ? 0.88 : 0.52) * width
  const fontSize = ((clip.text?.fontSize || (isSub ? 28 : 48)) * width) / compW
  const fontWeight = clip.text?.bold ? 700 : 500
  const fontFamily = clip.text?.fontFamily || 'system-ui, sans-serif'
  const align = clip.text?.align || 'center'
  const lines = text.split('\n')
  const lineHeight = fontSize * 1.25
  const totalH = lines.length * lineHeight

  ctx.save()
  ctx.globalAlpha = opacity
  ctx.filter = buildCanvasFilter(undefined, trans.brightnessMul)
  ctx.translate(cx, cy)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.scale(scale, scale)

  if (trans.wipeLeftRatio > 0 || trans.wipeRightRatio > 0) {
    const clipLeft = -boxW / 2 + boxW * trans.wipeLeftRatio
    const clipRight = boxW / 2 - boxW * trans.wipeRightRatio
    ctx.beginPath()
    ctx.rect(clipLeft, -height / 2, Math.max(0, clipRight - clipLeft), height)
    ctx.clip()
  }

  ctx.font = `${fontWeight} ${fontSize}px ${fontFamily}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = align

  const maxLineW = lines.reduce((m, line) => Math.max(m, ctx.measureText(line).width), 0)
  const bgColor = clip.text?.bgColor || (isSub ? 'rgba(0,0,0,0.68)' : '')
  if (bgColor) {
    const padX = (14 * width) / compW
    const padY = (6 * width) / compW
    const pillW = maxLineW + padX * 2
    const pillH = totalH + padY * 2
    const pillX = align === 'left' ? -boxW / 2 : align === 'right' ? boxW / 2 - pillW : -pillW / 2
    ctx.fillStyle = bgColor
    ctx.beginPath()
    ctx.roundRect(pillX, -pillH / 2, pillW, pillH, (6 * width) / compW)
    ctx.fill()
  }

  ctx.fillStyle = clip.text?.color || '#ffffff'
  ctx.shadowColor = 'rgba(0,0,0,0.65)'
  ctx.shadowBlur = (8 * width) / compW
  ctx.shadowOffsetY = (2 * width) / compW

  const textX = align === 'left' ? -boxW / 2 + (bgColor ? (14 * width) / compW : 0) : align === 'right' ? boxW / 2 - (bgColor ? (14 * width) / compW : 0) : 0
  lines.forEach((line, idx) => {
    const lineY = -totalH / 2 + lineHeight * (idx + 0.5)
    ctx.fillText(line, textX, lineY)
  })
  ctx.restore()
}

export type ClientExportResult = {
  blob: Blob
  blobUrl: string
}

function seekVideo(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  return new Promise(resolve => {
    if (Math.abs(video.currentTime - timeSeconds) < 0.015) {
      resolve()
      return
    }
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked)
      resolve()
    }
    video.addEventListener('seeked', onSeeked, { once: true })
    video.currentTime = Math.max(0, timeSeconds)
  })
}

/**
 * Executes high-efficiency in-browser export using WebCodecs (GPU/CPU fallback),
 * zero-copy OffscreenCanvas / 2D Canvas compositing, backpressure throttling,
 * and streaming MP4 muxing via mp4-muxer.
 */
export async function runClientExport({
  settings,
  clips,
  tracks,
  media,
  projectWidth = 1280,
  projectHeight = 720,
  onProgress,
  signal,
}: ClientExportParams): Promise<ClientExportResult> {
  if (clips.length === 0) {
    throw new Error('Timeline is empty. Cannot export an empty timeline.')
  }

  // 1. Determine composition bounds and frame metrics
  const { width, height } = RESOLUTION_DIMENSIONS[settings.resolution]
  const fps = settings.frameRate
  const bitrate = BITRATE_PRESETS[settings.resolution][settings.quality]

  // Total frames in project (30 FPS) vs export FPS
  const maxProjectFrame = clips.reduce((acc, c) => Math.max(acc, c.at + c.length), 1)
  const totalFrames = Math.max(1, Math.ceil((maxProjectFrame * fps) / FPS))

  onProgress({
    frame: 0,
    totalFrames,
    percent: 0,
    stage: 'preparing',
  })

  // 2. Detect hardware acceleration mode
  const hardwareProbe = await detectVideoAcceleration(width, height, fps)
  if (hardwareProbe.mode === 'unsupported') {
    throw new Error(
      hardwareProbe.error || 'Your browser does not support WebCodecs H.264 video encoding.',
    )
  }

  const mediaMap = new Map(media.map(m => [m.id, m]))
  const orderedLayers = orderCompositionClips(clips, tracks, media)

  // 3. Preload visual media elements (video, images)
  const visualElements = new Map<string, HTMLVideoElement | HTMLImageElement>()
  for (const { asset } of orderedLayers) {
    if (visualElements.has(asset.id)) continue

    if (asset.kind === 'video') {
      const v = document.createElement('video')
      v.crossOrigin = 'anonymous'
      v.muted = true
      v.playsInline = true
      v.preload = 'auto'
      v.src = asset.src
      await new Promise<void>((resolve, reject) => {
        v.onloadeddata = () => resolve()
        v.onerror = () => reject(new Error(`Failed to load video source: ${asset.name}`))
        v.load()
      })
      visualElements.set(asset.id, v)
    } else if (asset.kind === 'image') {
      const img = document.createElement('img')
      img.crossOrigin = 'anonymous'
      img.src = asset.src
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve()
        img.onerror = () => reject(new Error(`Failed to load image source: ${asset.name}`))
      })
      visualElements.set(asset.id, img)
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Export cancelled by user', 'AbortError')
  }

  // 4. Detect audio codec and check for active timeline audio tracks
  const target = new ArrayBufferTarget()
  const trackMap = new Map(tracks.map(t => [t.id, t]))
  const hasAudioClips = clips.some(c => {
    const a = mediaMap.get(c.mediaId)
    const t = trackMap.get(c.trackId)
    return a && !t?.muted && (a.kind === 'audio' || a.kind === 'video') && c.volume > 0
  })

  const supportedAudioCodec = hasAudioClips ? await detectSupportedAudioCodec() : null

  const muxer = new Muxer({
    target,
    video: {
      codec: 'avc',
      width,
      height,
      frameRate: fps,
    },
    audio: supportedAudioCodec
      ? {
          codec: supportedAudioCodec.muxerCodec,
          numberOfChannels: 2,
          sampleRate: 48000,
        }
      : undefined,
    fastStart: 'in-memory',
  })

  // 5. Render & encode audio if timeline contains audio tracks and codec is available
  if (supportedAudioCodec) {
    onProgress({
      frame: 0,
      totalFrames,
      percent: 5,
      stage: 'audio',
    })

    try {
      await renderAndEncodeAudio({
        clips,
        tracks,
        mediaMap,
        totalProjectFrames: maxProjectFrame,
        audioCodec: supportedAudioCodec,
        sink: {
          addAudioChunk: (chunk, meta) => muxer.addAudioChunk(chunk, meta),
        },
        signal,
      })
    } catch (err) {
      console.warn('Audio rendering failed or skipped, proceeding with video:', err)
    }
  }

  if (signal?.aborted) {
    throw new DOMException('Export cancelled by user', 'AbortError')
  }

  // 6. Setup VideoEncoder
  let encoderError: Error | null = null
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta)
    },
    error: err => {
      encoderError = err
    },
  })

  videoEncoder.configure({
    codec: hardwareProbe.codec,
    width,
    height,
    bitrate,
    framerate: fps,
    hardwareAcceleration:
      hardwareProbe.mode === 'hardware' ? 'prefer-hardware' : 'prefer-software',
    avc: { format: 'avc' },
  })

  // 7. Setup Canvas Compositor
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (!ctx) {
    throw new Error('Failed to create 2D canvas rendering context.')
  }

  const frameDurationUs = Math.round(1_000_000 / fps)

  // 8. Main Frame Compositing & Encoding Loop
  for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
    if (signal?.aborted) {
      videoEncoder.close()
      throw new DOMException('Export cancelled by user', 'AbortError')
    }
    if (encoderError) {
      videoEncoder.close()
      throw encoderError
    }

    // A. Clear canvas with baseline background color (#050607)
    ctx.fillStyle = '#050607'
    ctx.fillRect(0, 0, width, height)

    const projectFrame = (frameIndex * FPS) / fps

    // B. Composite active visual layers in track order
    for (const { clip, asset } of orderedLayers) {
      if (!isClipActiveAtFrame(clip.at, clip.length, projectFrame)) continue

      const element = visualElements.get(asset.id)
      if (!element) continue

      const localFrame = projectFrame - clip.at
      const scale = evaluateKeyframes(clip.keyframes?.scale, localFrame, clip.scale && clip.scale > 0 ? clip.scale : 1)
      const x = evaluateKeyframes(clip.keyframes?.x, localFrame, clip.x ?? 0)
      const y = evaluateKeyframes(clip.keyframes?.y, localFrame, clip.y ?? 0)
      const rotation = evaluateKeyframes(clip.keyframes?.rotation, localFrame, clip.rotation ?? 0)
      const baseOpacity = evaluateKeyframes(clip.keyframes?.opacity, localFrame, clip.opacity ?? 1)
      const trans = computeTransitionState(clip, localFrame, width)
      const opacity = Math.max(0, Math.min(1, baseOpacity * trans.opacityMul))
      if (opacity <= 0) continue

      let srcW = 0
      let srcH = 0
      if (asset.kind === 'video' && element instanceof HTMLVideoElement) {
        const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
        const sourceTime = Math.max(0, (localFrame * speed + clip.offset) / FPS)
        await seekVideo(element, sourceTime)
        srcW = element.videoWidth
        srcH = element.videoHeight
      } else if (asset.kind === 'image' && element instanceof HTMLImageElement) {
        srcW = element.naturalWidth
        srcH = element.naturalHeight
      } else {
        continue
      }

      let rect = calculateLetterbox(width, height, srcW, srcH)
      if (clip.fitMode === 'fill') {
        rect = { dx: 0, dy: 0, dWidth: width, dHeight: height }
      } else if (clip.fitMode === 'cover' && srcW > 0 && srcH > 0) {
        const coverScale = Math.max(width / srcW, height / srcH)
        const dWidth = Math.round(srcW * coverScale)
        const dHeight = Math.round(srcH * coverScale)
        rect = {
          dx: Math.round((width - dWidth) / 2),
          dy: Math.round((height - dHeight) / 2),
          dWidth,
          dHeight,
        }
      }

      ctx.save()
      ctx.globalAlpha = opacity
      ctx.filter = buildCanvasFilter(clip.color, trans.brightnessMul)
      ctx.translate(width / 2 + (x * width) / projectWidth + trans.extraTranslateX, height / 2 + (y * height) / projectHeight)
      ctx.rotate((rotation * Math.PI) / 180)
      ctx.scale(scale, scale)

      const cropTop = (clip.crop?.top ?? 0) * height
      const cropRight = (clip.crop?.right ?? 0) * width
      const cropBottom = (clip.crop?.bottom ?? 0) * height
      const cropLeft = (clip.crop?.left ?? 0) * width
      const wipeLeft = Math.max(cropLeft, width * trans.wipeLeftRatio)
      const wipeRight = Math.max(wipeLeft, width * (1 - trans.wipeRightRatio) - cropRight)
      const clipTop = cropTop
      const clipBottom = Math.max(clipTop, height - cropBottom)
      if (wipeLeft > 0 || wipeRight < width || clipTop > 0 || clipBottom < height) {
        ctx.beginPath()
        ctx.rect(wipeLeft - width / 2, clipTop - height / 2, Math.max(0, wipeRight - wipeLeft), Math.max(0, clipBottom - clipTop))
        ctx.clip()
      }

      ctx.drawImage(element, rect.dx - width / 2, rect.dy - height / 2, rect.dWidth, rect.dHeight)
      ctx.restore()
    }

    // B2. Composite active text and subtitle overlays on top
    for (const clip of clips) {
      if (clip.kind !== 'text' && clip.kind !== 'subtitle') continue
      if (!isClipActiveAtFrame(clip.at, clip.length, projectFrame)) continue
      drawTextOverlay(ctx, clip, projectFrame - clip.at, width, height, projectWidth, projectHeight)
    }

    // C. Capture zero-copy VideoFrame
    const timestampUs = frameIndex * frameDurationUs
    const videoFrame = new VideoFrame(canvas, {
      timestamp: timestampUs,
      duration: frameDurationUs,
    })

    // Keyframe every 2 seconds (or first frame)
    const isKeyframe = frameIndex % (fps * 2) === 0
    videoEncoder.encode(videoFrame, { keyFrame: isKeyframe })
    videoFrame.close() // Reclaim GPU memory immediately

    // D. Backpressure control: throttle loop if encoder queue is backed up
    if (videoEncoder.encodeQueueSize > 5) {
      await new Promise(resolve => {
        videoEncoder.ondequeue = () => {
          if (videoEncoder.encodeQueueSize <= 2) {
            videoEncoder.ondequeue = null
            resolve(true)
          }
        }
      })
    }

    // E. Emit progress
    const percent = Math.min(99, Math.round(((frameIndex + 1) / totalFrames) * 90) + 5)
    onProgress({
      frame: frameIndex + 1,
      totalFrames,
      percent,
      stage: 'rendering',
    })
  }

  // 9. Flush VideoEncoder
  onProgress({
    frame: totalFrames,
    totalFrames,
    percent: 98,
    stage: 'muxing',
  })

  await videoEncoder.flush()
  videoEncoder.close()

  // 10. Finalize MP4 Container
  muxer.finalize()

  const blob = new Blob([target.buffer], { type: 'video/mp4' })
  const blobUrl = URL.createObjectURL(blob)

  onProgress({
    frame: totalFrames,
    totalFrames,
    percent: 100,
    stage: 'completed',
  })

  return { blob, blobUrl }
}
