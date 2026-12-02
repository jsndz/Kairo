import type { Clip, Media, Track } from '../../editor/state/model.ts'
import type { ClientExportProgress, ExportSettings, GpuPreference } from '../domain/types.ts'

export type SerializedAudioChunk = {
  data: Uint8Array
  type: 'key' | 'delta'
  timestamp: number
  duration: number
  meta?: EncodedAudioChunkMetadata
}

export function runExportInWorker(params: {
  settings: ExportSettings
  clips: Clip[]
  tracks: Track[]
  media: Media[]
  projectWidth: number
  projectHeight: number
  useGpu: boolean
  gpuPreference: GpuPreference
  audioMuxerCodec: 'aac' | 'opus' | null
  audioChunks: SerializedAudioChunk[]
  onProgress: (progress: ClientExportProgress) => void
  signal?: AbortSignal
}): Promise<ArrayBuffer | null> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' })
    let settled = false

    const cleanup = () => {
      if (params.signal) {
        params.signal.removeEventListener('abort', onAbort)
      }
      worker.terminate()
    }

    const onAbort = () => {
      if (settled) return
      settled = true
      worker.postMessage({ type: 'abort' })
      cleanup()
      reject(new DOMException('Export cancelled by user', 'AbortError'))
    }

    if (params.signal) {
      if (params.signal.aborted) {
        cleanup()
        reject(new DOMException('Export cancelled by user', 'AbortError'))
        return
      }
      params.signal.addEventListener('abort', onAbort, { once: true })
    }

    worker.onmessage = (event: MessageEvent) => {
      const msg = event.data as
        | { type: 'progress'; progress: ClientExportProgress }
        | { type: 'done'; buffer: ArrayBuffer }
        | { type: 'fallback-main-thread' }
        | { type: 'error'; message: string; aborted?: boolean }

      if (msg.type === 'progress') {
        params.onProgress(msg.progress)
      } else if (msg.type === 'done') {
        if (settled) return
        settled = true
        cleanup()
        resolve(msg.buffer)
      } else if (msg.type === 'fallback-main-thread') {
        if (settled) return
        settled = true
        cleanup()
        resolve(null)
      } else if (msg.type === 'error') {
        if (settled) return
        settled = true
        cleanup()
        if (msg.aborted) {
          reject(new DOMException('Export cancelled by user', 'AbortError'))
        } else {
          reject(new Error(msg.message || 'Worker export failed.'))
        }
      }
    }

    worker.onerror = err => {
      if (settled) return
      settled = true
      cleanup()
      reject(new Error(err.message || 'Export worker crashed.'))
    }

    worker.postMessage({
      type: 'start',
      payload: {
        settings: params.settings,
        clips: params.clips,
        tracks: params.tracks,
        media: params.media,
        projectWidth: params.projectWidth,
        projectHeight: params.projectHeight,
        useGpu: params.useGpu,
        gpuPreference: params.gpuPreference,
        audioMuxerCodec: params.audioMuxerCodec,
        audioChunks: params.audioChunks,
      },
    })
  })
}
