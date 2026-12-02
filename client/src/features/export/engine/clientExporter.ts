import { Muxer, ArrayBufferTarget } from 'mp4-muxer'
import { FPS, type Clip, type Media, type Track } from '../../editor/state/model.ts'
import { orderCompositionClips } from '../../editor/domain/timeline/composition.ts'
import { evaluateKeyframes } from '../../editor/domain/timeline/keyframes.ts'
import type { ClientExportProgress, ExportSettings, GpuPreference } from '../domain/types.ts'
import {
  BITRATE_PRESETS,
  calculateLetterbox,
  isClipActiveAtFrame,
  RESOLUTION_DIMENSIONS,
} from './compositor.ts'
import { detectVideoAcceleration, isLinuxBrowser } from './hardware.ts'
import { detectSupportedAudioCodec, renderAndEncodeAudio } from './audioPipeline.ts'
import { WebGPUCompositor } from './webgpuCompositor.ts'
import { WebGL2Compositor } from './webgl2Compositor.ts'
import { Mp4FrameDecoder } from './mp4FrameDecoder.ts'
import { computeTransitionState, drawTextOverlay, drawVisualClip2D } from './canvas2dRenderer.ts'
import { runExportInWorker, type SerializedAudioChunk } from './exportWorkerClient.ts'

export type { SerializedAudioChunk } from './exportWorkerClient.ts'

export type ClientExportParams = {
  settings: ExportSettings
  clips: Clip[]
  tracks: Track[]
  media: Media[]
  projectWidth?: number
  projectHeight?: number
  useGpu?: boolean
  gpuPreference?: GpuPreference
  onProgress: (progress: ClientExportProgress) => void
  signal?: AbortSignal
}

export type ClientExportResult = {
  blob: Blob
  blobUrl: string
}

export type VideoExportCoreParams = {
  settings: ExportSettings
  clips: Clip[]
  tracks: Track[]
  media: Media[]
  projectWidth?: number
  projectHeight?: number
  useGpu?: boolean
  gpuPreference?: GpuPreference
  audioMuxerCodec: 'aac' | 'opus' | null
  audioChunks: SerializedAudioChunk[]
  allowMainThreadMedia: boolean
  onProgress: (progress: ClientExportProgress) => void
  signal?: AbortSignal
}

function loadVideoElement(src: string, name: string): Promise<HTMLVideoElement> {
  const v = document.createElement('video')
  v.crossOrigin = 'anonymous'
  v.muted = true
  v.playsInline = true
  v.preload = 'auto'
  v.src = src
  return new Promise<HTMLVideoElement>((resolve, reject) => {
    v.onloadeddata = () => resolve(v)
    v.onerror = () => reject(new Error(`Failed to load video source: ${name}`))
    v.load()
  })
}

function seekVideo(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  const target = Math.max(0, timeSeconds)
  return new Promise(resolve => {
    if (!video.seeking && Math.abs(video.currentTime - target) < 0.008) {
      resolve()
      return
    }
    const onSeeked = () => {
      video.removeEventListener('seeked', onSeeked)
      resolve()
    }
    video.addEventListener('seeked', onSeeked, { once: true })
    video.currentTime = target
  })
}

async function loadImageAsset(src: string, name: string): Promise<HTMLImageElement | ImageBitmap> {
  if (typeof document === 'undefined' && typeof createImageBitmap === 'function') {
    const res = await fetch(src)
    if (!res.ok) throw new Error(`Failed to load image source: ${name}`)
    return await createImageBitmap(await res.blob())
  }
  const img = document.createElement('img')
  img.crossOrigin = 'anonymous'
  img.src = src
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve()
    img.onerror = () => reject(new Error(`Failed to load image source: ${name}`))
  })
  return img
}

function computeClipRect(
  clip: Clip,
  width: number,
  height: number,
  srcW: number,
  srcH: number,
): { dx: number; dy: number; dWidth: number; dHeight: number } {
  if (clip.fitMode === 'fill') {
    return { dx: 0, dy: 0, dWidth: width, dHeight: height }
  }
  if (clip.fitMode === 'cover' && srcW > 0 && srcH > 0) {
    const coverScale = Math.max(width / srcW, height / srcH)
    const dWidth = Math.round(srcW * coverScale)
    const dHeight = Math.round(srcH * coverScale)
    return {
      dx: Math.round((width - dWidth) / 2),
      dy: Math.round((height - dHeight) / 2),
      dWidth,
      dHeight,
    }
  }
  return calculateLetterbox(width, height, srcW, srcH)
}

/**
 * Executes video compositing, WebCodecs encoding, and MP4 muxing.
 * Runs inside a Web Worker with OffscreenCanvas when possible, or on the main thread as fallback.
 * Returns null only when running in Worker mode and a non-MP4 video requires HTMLVideoElement.
 */
export async function executeVideoExportPipeline({
  settings,
  clips,
  tracks,
  media,
  projectWidth = 1280,
  projectHeight = 720,
  useGpu = false,
  gpuPreference = 'auto',
  audioMuxerCodec,
  audioChunks,
  allowMainThreadMedia,
  onProgress,
  signal,
}: VideoExportCoreParams): Promise<ArrayBuffer | null> {
  const { width, height } = RESOLUTION_DIMENSIONS[settings.resolution]
  const fps = settings.frameRate
  const bitrate = BITRATE_PRESETS[settings.resolution][settings.quality]
  const maxProjectFrame = clips.reduce((acc, c) => Math.max(acc, c.at + c.length), 1)
  const totalFrames = Math.max(1, Math.ceil((maxProjectFrame * fps) / FPS))

  const hardwareProbe = await detectVideoAcceleration(width, height, fps, useGpu)
  if (hardwareProbe.mode === 'unsupported') {
    throw new Error(
      hardwareProbe.error || 'Your browser does not support WebCodecs H.264 video encoding.',
    )
  }

  const trackMap = new Map(tracks.map(t => [t.id, t]))
  const orderedLayers = orderCompositionClips(clips, tracks, media).filter(({ clip, asset }) => {
    const track = trackMap.get(clip.trackId)
    return asset.kind !== 'audio' && track?.kind !== 'audio'
  })

  const visualElements = new Map<string, HTMLVideoElement | HTMLImageElement | ImageBitmap>()
  const mp4Decoders = new Map<string, Mp4FrameDecoder>()
  for (const { asset } of orderedLayers) {
    if (visualElements.has(asset.id) || mp4Decoders.has(asset.id)) continue

    if (asset.kind === 'video') {
      const mp4Dec = await Mp4FrameDecoder.create(asset.src, signal)
      if (mp4Dec) {
        mp4Decoders.set(asset.id, mp4Dec)
      } else if (allowMainThreadMedia) {
        visualElements.set(asset.id, await loadVideoElement(asset.src, asset.name))
      } else {
        for (const dec of mp4Decoders.values()) dec.dispose()
        mp4Decoders.clear()
        return null
      }
    } else if (asset.kind === 'image') {
      visualElements.set(asset.id, await loadImageAsset(asset.src, asset.name))
    }
  }

  if (signal?.aborted) {
    for (const dec of mp4Decoders.values()) dec.dispose()
    throw new DOMException('Export cancelled by user', 'AbortError')
  }

  const target = new ArrayBufferTarget()
  const muxer = new Muxer({
    target,
    video: { codec: 'avc', width, height, frameRate: fps },
    audio: audioMuxerCodec
      ? { codec: audioMuxerCodec, numberOfChannels: 2, sampleRate: 48000 }
      : undefined,
    fastStart: 'in-memory',
  })

  if (audioMuxerCodec) {
    for (const chunk of audioChunks) {
      muxer.addAudioChunkRaw(chunk.data, chunk.type, chunk.timestamp, chunk.duration, chunk.meta)
    }
  }

  let encoderError: Error | null = null
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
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
    hardwareAcceleration: hardwareProbe.mode === 'hardware' ? 'prefer-hardware' : 'prefer-software',
    avc: { format: 'avc' },
  })

  const preferWebGL2First = isLinuxBrowser() && gpuPreference === 'auto'
  let webgpu: WebGPUCompositor | null = null
  let webgl2: WebGL2Compositor | null = null
  if (useGpu) {
    if (preferWebGL2First) {
      webgl2 = WebGL2Compositor.create(width, height)
      if (!webgl2) webgpu = await WebGPUCompositor.create(width, height)
    } else {
      if (gpuPreference !== 'webgl2') webgpu = await WebGPUCompositor.create(width, height)
      if (!webgpu && gpuPreference !== 'webgpu') webgl2 = WebGL2Compositor.create(width, height)
    }
  }

  let gpuCompositor: WebGPUCompositor | WebGL2Compositor | null = webgpu ?? webgl2
  let compositorBackend: 'webgpu' | 'webgl2' | 'canvas2d' = webgpu ? 'webgpu' : webgl2 ? 'webgl2' : 'canvas2d'
  let gpuActive = gpuCompositor !== null
  const encoderMode = hardwareProbe.mode === 'hardware' ? 'hardware' : 'software'
  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height })
  const ctx = canvas.getContext('2d', { alpha: gpuCompositor !== null }) as
    | CanvasRenderingContext2D
    | OffscreenCanvasRenderingContext2D
    | null
  if (!ctx) {
    gpuCompositor?.dispose()
    throw new Error('Failed to create 2D canvas rendering context.')
  }

  const frameDurationUs = Math.round(1_000_000 / fps)
  let lastProgressAt = 0

  try {
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      if (signal?.aborted) {
        videoEncoder.close()
        throw new DOMException('Export cancelled by user', 'AbortError')
      }
      if (encoderError) {
        videoEncoder.close()
        throw encoderError
      }

      const projectFrame = (frameIndex * FPS) / fps

      if (gpuCompositor) {
        gpuCompositor.beginFrame()
      } else {
        ctx.fillStyle = '#050607'
        ctx.fillRect(0, 0, width, height)
      }

      for (const { clip, asset } of orderedLayers) {
        if (!isClipActiveAtFrame(clip.at, clip.length, projectFrame)) continue

        const mp4Dec = mp4Decoders.get(asset.id)
        const element = visualElements.get(asset.id)
        if (!mp4Dec && !element) continue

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
        let activeVideo: HTMLVideoElement | VideoFrame | null = null
        if (asset.kind === 'video' && mp4Dec) {
          const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
          const sourceTime = Math.max(0, (localFrame * speed + clip.offset) / FPS)
          const decoded = await mp4Dec.getFrameAt(sourceTime)
          if (!decoded) continue
          activeVideo = decoded
          srcW = decoded.displayWidth || mp4Dec.width
          srcH = decoded.displayHeight || mp4Dec.height
        } else if (asset.kind === 'video' && typeof HTMLVideoElement !== 'undefined' && element instanceof HTMLVideoElement) {
          const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
          const sourceTime = Math.max(0, (localFrame * speed + clip.offset) / FPS)
          await seekVideo(element, sourceTime)
          activeVideo = element
          srcW = element.videoWidth
          srcH = element.videoHeight
        } else if (asset.kind === 'image' && element) {
          srcW = 'naturalWidth' in element ? element.naturalWidth : (element as ImageBitmap).width
          srcH = 'naturalHeight' in element ? element.naturalHeight : (element as ImageBitmap).height
        } else {
          continue
        }

        const rect = computeClipRect(clip, width, height, srcW, srcH)

        if (gpuCompositor) {
          const drawParams = {
            centerX: width / 2 + (x * width) / projectWidth + trans.extraTranslateX,
            centerY: height / 2 + (y * height) / projectHeight,
            quadW: rect.dWidth * scale,
            quadH: rect.dHeight * scale,
            rotationRad: (rotation * Math.PI) / 180,
            opacity,
            brightnessMul: trans.brightnessMul,
            color: clip.color,
            clipLeft: Math.max(clip.crop?.left ?? 0, trans.wipeLeftRatio),
            clipRight: Math.min(1 - (clip.crop?.right ?? 0), 1 - trans.wipeRightRatio),
            clipTop: clip.crop?.top ?? 0,
            clipBottom: 1 - (clip.crop?.bottom ?? 0),
          }
          if (asset.kind === 'video' && activeVideo) {
            gpuCompositor.drawVideo(activeVideo, drawParams)
          } else if (asset.kind === 'image' && element && !('videoWidth' in element)) {
            gpuCompositor.drawImage(asset.id, element, drawParams)
          }
        } else {
          const drawSrc = activeVideo ?? element
          if (drawSrc) {
            drawVisualClip2D(
              ctx,
              drawSrc,
              clip,
              trans,
              rect,
              { x, y, scale, rotation, opacity },
              width,
              height,
              projectWidth,
              projectHeight,
            )
          }
        }
      }

      const activeTextClips = clips.filter(
        c => (c.kind === 'text' || c.kind === 'subtitle') && isClipActiveAtFrame(c.at, c.length, projectFrame),
      )
      if (activeTextClips.length > 0) {
        if (gpuCompositor) ctx.clearRect(0, 0, width, height)
        for (const clip of activeTextClips) {
          drawTextOverlay(ctx, clip, projectFrame - clip.at, width, height, projectWidth, projectHeight)
        }
        if (gpuCompositor) {
          gpuCompositor.drawOverlayCanvas(canvas, {
            centerX: width / 2,
            centerY: height / 2,
            quadW: width,
            quadH: height,
            rotationRad: 0,
            opacity: 1,
            brightnessMul: 1,
            clipLeft: 0,
            clipRight: 1,
            clipTop: 0,
            clipBottom: 1,
          })
        }
      }

      if (gpuCompositor) {
        gpuCompositor.endFrame()
        if (webgpu) await webgpu.sync()
      }

      const timestampUs = frameIndex * frameDurationUs
      let videoFrame: VideoFrame
      try {
        if (gpuCompositor?.isLost()) throw new Error('GPU compositor device lost')
        const sourceCanvas = gpuCompositor ? gpuCompositor.getCanvas() : canvas
        videoFrame = new VideoFrame(sourceCanvas, {
          timestamp: timestampUs,
          duration: frameDurationUs,
        })
      } catch {
        const wasWebGPU = webgpu !== null
        gpuCompositor?.dispose()
        webgpu = null
        webgl2 = null
        gpuCompositor = null
        if (wasWebGPU && gpuPreference !== 'webgpu') {
          webgl2 = WebGL2Compositor.create(width, height)
          if (webgl2) {
            gpuCompositor = webgl2
            compositorBackend = 'webgl2'
            gpuActive = true
          }
        }
        if (!gpuCompositor) {
          compositorBackend = 'canvas2d'
          gpuActive = false
        }
        ctx.fillStyle = '#050607'
        ctx.fillRect(0, 0, width, height)
        for (const { clip, asset } of orderedLayers) {
          if (!isClipActiveAtFrame(clip.at, clip.length, projectFrame)) continue
          const localFrame = projectFrame - clip.at
          const trans = computeTransitionState(clip, localFrame, width)
          const baseOpacity = evaluateKeyframes(clip.keyframes?.opacity, localFrame, clip.opacity ?? 1)
          const opacity = Math.max(0, Math.min(1, baseOpacity * trans.opacityMul))
          if (opacity <= 0) continue

          const mp4Dec = mp4Decoders.get(asset.id)
          const el = visualElements.get(asset.id)
          let drawSrc: HTMLVideoElement | HTMLImageElement | ImageBitmap | VideoFrame | undefined = el
          let srcW = 0
          let srcH = 0
          if (asset.kind === 'video' && mp4Dec) {
            const speed = clip.speed && clip.speed > 0 ? clip.speed : 1
            const decoded = await mp4Dec.getFrameAt(Math.max(0, (localFrame * speed + clip.offset) / FPS))
            if (decoded) {
              drawSrc = decoded
              srcW = decoded.displayWidth || mp4Dec.width
              srcH = decoded.displayHeight || mp4Dec.height
            }
          } else if (typeof HTMLVideoElement !== 'undefined' && el instanceof HTMLVideoElement) {
            srcW = el.videoWidth
            srcH = el.videoHeight
          } else if (el) {
            srcW = 'naturalWidth' in el ? el.naturalWidth : (el as ImageBitmap).width
            srcH = 'naturalHeight' in el ? el.naturalHeight : (el as ImageBitmap).height
          }
          if (!drawSrc) continue
          drawVisualClip2D(
            ctx,
            drawSrc,
            clip,
            trans,
            computeClipRect(clip, width, height, srcW, srcH),
            { x: 0, y: 0, scale: 1, rotation: 0, opacity },
            width,
            height,
            projectWidth,
            projectHeight,
          )
        }
        for (const clip of activeTextClips) {
          drawTextOverlay(ctx, clip, projectFrame - clip.at, width, height, projectWidth, projectHeight)
        }
        videoFrame = new VideoFrame(canvas, { timestamp: timestampUs, duration: frameDurationUs })
      }

      videoEncoder.encode(videoFrame, { keyFrame: frameIndex % (fps * 2) === 0 })
      videoFrame.close()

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

      const now = performance.now()
      if (frameIndex === totalFrames - 1 || now - lastProgressAt >= 100) {
        lastProgressAt = now
        const percent = Math.min(99, Math.round(((frameIndex + 1) / totalFrames) * 90) + 5)
        onProgress({
          frame: frameIndex + 1,
          totalFrames,
          percent,
          stage: 'rendering',
          gpuActive,
          compositorBackend,
          encoderMode,
        })
      }
    }

    onProgress({ frame: totalFrames, totalFrames, percent: 98, stage: 'muxing' })
    await videoEncoder.flush()
    videoEncoder.close()
  } finally {
    gpuCompositor?.dispose()
    for (const dec of mp4Decoders.values()) dec.dispose()
    mp4Decoders.clear()
  }

  muxer.finalize()
  return target.buffer
}

/**
 * Executes in-browser export: renders audio on main thread (OfflineAudioContext),
 * then offloads video decoding, OffscreenCanvas compositing, VideoEncoder, and MP4 muxing
 * to a dedicated Web Worker so the UI stays responsive.
 */
export async function runClientExport({
  settings,
  clips,
  tracks,
  media,
  projectWidth = 1280,
  projectHeight = 720,
  useGpu = false,
  gpuPreference = 'auto',
  onProgress,
  signal,
}: ClientExportParams): Promise<ClientExportResult> {
  if (clips.length === 0) {
    throw new Error('Timeline is empty. Cannot export an empty timeline.')
  }

  const fps = settings.frameRate
  const maxProjectFrame = clips.reduce((acc, c) => Math.max(acc, c.at + c.length), 1)
  const totalFrames = Math.max(1, Math.ceil((maxProjectFrame * fps) / FPS))

  onProgress({ frame: 0, totalFrames, percent: 0, stage: 'preparing' })

  const baseHref = typeof window !== 'undefined' ? window.location.href : undefined
  const resolvedMedia = baseHref
    ? media.map(m => ({ ...m, src: m.src ? new URL(m.src, baseHref).href : m.src }))
    : media

  const mediaMap = new Map(resolvedMedia.map(m => [m.id, m]))
  const trackMap = new Map(tracks.map(t => [t.id, t]))
  const hasAudioClips = clips.some(c => {
    const a = mediaMap.get(c.mediaId)
    const t = trackMap.get(c.trackId)
    return a && !t?.muted && (a.kind === 'audio' || a.kind === 'video') && c.volume > 0
  })

  const supportedAudioCodec = hasAudioClips ? await detectSupportedAudioCodec() : null
  const audioChunks: SerializedAudioChunk[] = []

  if (supportedAudioCodec) {
    onProgress({ frame: 0, totalFrames, percent: 5, stage: 'audio' })
    try {
      await renderAndEncodeAudio({
        clips,
        tracks,
        mediaMap,
        totalProjectFrames: maxProjectFrame,
        audioCodec: supportedAudioCodec,
        sink: {
          addAudioChunk: (chunk, meta) => {
            const data = new Uint8Array(chunk.byteLength)
            chunk.copyTo(data)
            audioChunks.push({
              data,
              type: chunk.type,
              timestamp: chunk.timestamp,
              duration: chunk.duration ?? 0,
              meta,
            })
          },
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

  let mp4Buffer: ArrayBuffer | null = null
  const canUseWorker = typeof Worker !== 'undefined' && typeof OffscreenCanvas !== 'undefined'

  if (canUseWorker) {
    try {
      mp4Buffer = await runExportInWorker({
        settings,
        clips,
        tracks,
        media: resolvedMedia,
        projectWidth,
        projectHeight,
        useGpu,
        gpuPreference,
        audioMuxerCodec: supportedAudioCodec?.muxerCodec ?? null,
        audioChunks,
        onProgress,
        signal,
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      mp4Buffer = null
    }
  }

  if (!mp4Buffer) {
    mp4Buffer = await executeVideoExportPipeline({
      settings,
      clips,
      tracks,
      media: resolvedMedia,
      projectWidth,
      projectHeight,
      useGpu,
      gpuPreference,
      audioMuxerCodec: supportedAudioCodec?.muxerCodec ?? null,
      audioChunks,
      allowMainThreadMedia: true,
      onProgress,
      signal,
    })
  }

  if (!mp4Buffer) {
    throw new Error('Export failed to produce MP4 output.')
  }

  const blob = new Blob([mp4Buffer], { type: 'video/mp4' })
  const blobUrl = URL.createObjectURL(blob)
  onProgress({ frame: totalFrames, totalFrames, percent: 100, stage: 'completed' })
  return { blob, blobUrl }
}
