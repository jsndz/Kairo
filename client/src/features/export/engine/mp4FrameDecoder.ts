import { createFile, DataStream, type Movie, type Sample } from 'mp4box'

type BufferedSample = {
  data: Uint8Array
  timestampUs: number
  durationUs: number
  isSync: boolean
}

function extractCodecDescription(isoFile: ReturnType<typeof createFile>, trackId: number): Uint8Array | undefined {
  const trak = isoFile.getTrackById(trackId) as unknown as {
    mdia?: {
      minf?: {
        stbl?: {
          stsd?: {
            entries?: Array<Record<string, unknown>>
          }
        }
      }
    }
  }
  const entry = trak?.mdia?.minf?.stbl?.stsd?.entries?.[0]
  if (!entry) return undefined

  for (const key of ['avcC', 'hvcC', 'vpcC', 'av1C']) {
    const box = entry[key] as { write?: (stream: DataStream) => void } | undefined
    if (box && typeof box.write === 'function') {
      const stream = new DataStream(undefined, 0, 1) // 1 = BIG_ENDIAN
      box.write(stream)
      if (stream.buffer.byteLength > 8) {
        return new Uint8Array(stream.buffer, 8)
      }
    }
  }
  return undefined
}

/**
 * Sequential hardware-accelerated MP4 frame decoder using mp4box + WebCodecs VideoDecoder.
 * Avoids HTMLVideoElement per-frame seeking overhead while keeping memory bounded.
 */
export class Mp4FrameDecoder {
  readonly width: number
  readonly height: number
  private decoder: VideoDecoder
  private config: VideoDecoderConfig
  private samples: BufferedSample[]
  private nextSampleIdx = 0
  private decodedQueue: VideoFrame[] = []
  private currentFrame: VideoFrame | null = null
  private decodeError: Error | null = null
  private waiters: Array<() => void> = []

  private constructor(
    width: number,
    height: number,
    config: VideoDecoderConfig,
    samples: BufferedSample[],
  ) {
    this.width = width
    this.height = height
    this.config = config
    this.samples = samples
    this.decoder = this.createDecoder()
    this.decoder.configure(this.config)
  }

  private createDecoder(): VideoDecoder {
    return new VideoDecoder({
      output: frame => {
        this.decodedQueue.push(frame)
        this.notifyWaiters()
      },
      error: err => {
        this.decodeError = err instanceof Error ? err : new Error(String(err))
        this.notifyWaiters()
      },
    })
  }

  private notifyWaiters() {
    while (this.waiters.length > 0) {
      const resolve = this.waiters.shift()
      resolve?.()
    }
  }

  private waitForOutput(): Promise<void> {
    return new Promise(resolve => {
      this.waiters.push(resolve)
    })
  }

  static async create(src: string, signal?: AbortSignal): Promise<Mp4FrameDecoder | null> {
    if (typeof (globalThis as unknown as { VideoDecoder?: unknown }).VideoDecoder !== 'function') {
      return null
    }

    try {
      const response = await fetch(src, { signal })
      if (!response.ok) return null
      const buffer = await response.arrayBuffer()
      if (signal?.aborted) return null

      const mp4 = createFile()
      let movieInfo: Movie | null = null
      const collectedSamples: BufferedSample[] = []
      let targetTrackId = -1

      await new Promise<void>((resolve, reject) => {
        mp4.onError = (_mod, msg) => reject(new Error(msg))
        mp4.onReady = info => {
          movieInfo = info
          const vTrack = info.videoTracks[0]
          if (!vTrack) {
            resolve()
            return
          }
          targetTrackId = vTrack.id
          mp4.setExtractionOptions(vTrack.id, null, { nbSamples: 500 })
          mp4.start()
          resolve()
        }
        mp4.onSamples = (_id, _user, samples: Sample[]) => {
          for (const s of samples) {
            if (!s.data) continue
            const ts = s.timescale > 0 ? Math.round((s.cts * 1_000_000) / s.timescale) : 0
            const dur = s.timescale > 0 ? Math.round((s.duration * 1_000_000) / s.timescale) : 33_333
            collectedSamples.push({
              data: s.data,
              timestampUs: ts,
              durationUs: dur,
              isSync: s.is_sync,
            })
          }
        }

        const mp4Buf = buffer as ArrayBuffer & { fileStart: number }
        mp4Buf.fileStart = 0
        mp4.appendBuffer(mp4Buf)
        mp4.flush()
      })

      if (!movieInfo || targetTrackId < 0 || collectedSamples.length === 0) {
        return null
      }

      const vTrack = (movieInfo as Movie).videoTracks[0]
      if (!vTrack) return null

      // Ensure samples are ordered by decode order (mp4box delivers in DTS order, which VideoDecoder expects)
      const description = extractCodecDescription(mp4, targetTrackId)
      const codedWidth = vTrack.video?.width || vTrack.track_width
      const codedHeight = vTrack.video?.height || vTrack.track_height

      const baseConfig: VideoDecoderConfig = {
        codec: vTrack.codec,
        codedWidth,
        codedHeight,
        description,
        hardwareAcceleration: 'prefer-hardware',
      }

      let support = await VideoDecoder.isConfigSupported(baseConfig)
      if (!support.supported) {
        baseConfig.hardwareAcceleration = 'no-preference'
        support = await VideoDecoder.isConfigSupported(baseConfig)
        if (!support.supported) {
          return null
        }
      }

      return new Mp4FrameDecoder(codedWidth, codedHeight, baseConfig, collectedSamples)
    } catch {
      return null
    }
  }

  async getFrameAt(timeSeconds: number): Promise<VideoFrame | null> {
    if (this.decodeError) throw this.decodeError
    const targetUs = Math.max(0, Math.round(timeSeconds * 1_000_000))

    // If seeking backward before our current decoded frame, reset to nearest sync keyframe
    if (this.currentFrame && targetUs + 2_000 < this.currentFrame.timestamp) {
      let syncIdx = 0
      for (let i = 0; i < this.samples.length; i++) {
        if (this.samples[i].timestampUs <= targetUs && this.samples[i].isSync) {
          syncIdx = i
        }
        if (this.samples[i].timestampUs > targetUs && i > 0) break
      }
      this.clearBuffers()
      this.decoder.reset()
      this.decoder.configure(this.config)
      this.nextSampleIdx = syncIdx
    }

    // Advance decodedQueue until the next frame would be past targetUs (so currentFrame is closest <= targetUs)
    while (true) {
      if (this.decodeError) throw this.decodeError

      while (this.decodedQueue.length > 0) {
        const next = this.decodedQueue[0]
        if (!this.currentFrame || next.timestamp <= targetUs + 4_000) {
          this.currentFrame?.close()
          this.currentFrame = this.decodedQueue.shift()!
        } else {
          return this.currentFrame
        }
      }

      if (this.nextSampleIdx >= this.samples.length) {
        if (this.decoder.decodeQueueSize > 0) {
          await this.decoder.flush()
          continue
        }
        return this.currentFrame
      }

      // Feed a small batch of compressed samples sequentially
      const batchEnd = Math.min(this.samples.length, this.nextSampleIdx + 6)
      while (this.nextSampleIdx < batchEnd && this.decoder.decodeQueueSize < 8) {
        const s = this.samples[this.nextSampleIdx++]
        this.decoder.decode(
          new EncodedVideoChunk({
            type: s.isSync ? 'key' : 'delta',
            timestamp: s.timestampUs,
            duration: s.durationUs,
            data: s.data,
          }),
        )
      }

      if (this.nextSampleIdx >= this.samples.length && this.decodedQueue.length === 0) {
        await this.decoder.flush()
        continue
      }

      if (this.decodedQueue.length === 0) {
        await this.waitForOutput()
      }
    }
  }

  private clearBuffers() {
    this.currentFrame?.close()
    this.currentFrame = null
    for (const f of this.decodedQueue) f.close()
    this.decodedQueue.length = 0
  }

  dispose() {
    this.clearBuffers()
    try {
      if (this.decoder.state !== 'closed') this.decoder.close()
    } catch {
      /* Ignore decoder close errors. */
    }
  }
}
