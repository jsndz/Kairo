import type { Clip, Media, Track } from '../../editor/state/model.ts'
import type { ExportSettings, GpuPreference } from '../domain/types.ts'
import { executeVideoExportPipeline, type SerializedAudioChunk } from './clientExporter.ts'

type StartMessage = {
  type: 'start'
  payload: {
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
  }
}

type WorkerInMessage = StartMessage | { type: 'abort' }

let abortController: AbortController | null = null

self.onmessage = async (event: MessageEvent<WorkerInMessage>) => {
  const msg = event.data
  if (msg.type === 'abort') {
    abortController?.abort()
    return
  }
  if (msg.type !== 'start') return

  abortController = new AbortController()
  try {
    const buffer = await executeVideoExportPipeline({
      ...msg.payload,
      allowMainThreadMedia: false,
      signal: abortController.signal,
      onProgress: progress => {
        self.postMessage({ type: 'progress', progress })
      },
    })

    if (!buffer) {
      self.postMessage({ type: 'fallback-main-thread' })
      return
    }

    self.postMessage({ type: 'done', buffer }, { transfer: [buffer] })
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError'
    const message = err instanceof Error ? err.message : String(err)
    self.postMessage({ type: 'error', message, aborted })
  } finally {
    abortController = null
  }
}
