import type { AccelerationMode } from '../domain/types.ts'

export type AccelerationResult = {
  mode: AccelerationMode
  codec: string
  error?: string
}

export function isWebCodecsSupported(): boolean {
  const g = globalThis as unknown as { VideoEncoder?: unknown; VideoFrame?: unknown }
  return typeof g.VideoEncoder === 'function' && typeof g.VideoFrame === 'function'
}

export function isLinuxBrowser(): boolean {
  return typeof navigator !== 'undefined' && /linux/i.test(navigator.userAgent || '')
}

export function isWebGPUSupported(): boolean {
  return typeof navigator !== 'undefined' && Boolean((navigator as unknown as { gpu?: unknown }).gpu)
}

export type WebGPUStatus = {
  available: boolean
  reason?: string
}

export async function detectWebGPUStatus(): Promise<WebGPUStatus> {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return { available: false, reason: 'Requires HTTPS or localhost (insecure context).' }
  }
  if (!isWebGPUSupported()) {
    return { available: false, reason: 'navigator.gpu is disabled in this browser.' }
  }
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter: (opts?: unknown) => Promise<unknown> } }).gpu
    const adapter =
      (await gpu?.requestAdapter({ powerPreference: 'high-performance' })) ??
      (await gpu?.requestAdapter())
    if (!adapter) {
      return {
        available: false,
        reason: 'requestAdapter() returned null (Vulkan may be disabled on Linux).',
      }
    }
    return { available: true }
  } catch (err) {
    return { available: false, reason: err instanceof Error ? err.message : 'WebGPU adapter error.' }
  }
}

export async function detectWebGPUAdapter(): Promise<boolean> {
  const status = await detectWebGPUStatus()
  return status.available
}

export function detectWebGL2Hardware(): boolean {
  try {
    const canvas =
      typeof OffscreenCanvas !== 'undefined'
        ? new OffscreenCanvas(16, 16)
        : typeof document !== 'undefined'
          ? document.createElement('canvas')
          : null
    if (!canvas) return false
    const gl = canvas.getContext('webgl2', {
      failIfMajorPerformanceCaveat: true,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null
    if (!gl) return false
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    const renderer = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '') : ''
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return !/swiftshader|llvmpipe|software/i.test(renderer)
  } catch {
    return false
  }
}

/**
 * Probes browser WebCodecs support for H.264 video encoding.
 * Evaluates 'prefer-hardware' first (GPU); if unsupported, falls back to 'prefer-software' (CPU).
 */
export async function detectVideoAcceleration(
  width = 1920,
  height = 1080,
  fps = 30,
  allowHardware = true,
): Promise<AccelerationResult> {
  if (!isWebCodecsSupported()) {
    return {
      mode: 'unsupported',
      codec: '',
      error: 'WebCodecs VideoEncoder API is not supported in this browser.',
    }
  }

  // Profile candidates in order of preference:
  // avc1.640028 -> High Profile, Level 4.0 (1080p@30)
  // avc1.4d0028 -> Main Profile, Level 4.0
  // avc1.42001f -> Baseline Profile, Level 3.1
  const candidateCodecs = ['avc1.640028', 'avc1.4d0028', 'avc1.42001f']

  // 1. Check GPU Hardware Acceleration (when enabled)
  if (allowHardware) {
    for (const codec of candidateCodecs) {
      try {
        const support = await VideoEncoder.isConfigSupported({
          codec,
          width,
          height,
          bitrate: 8_000_000,
          framerate: fps,
          hardwareAcceleration: 'prefer-hardware',
        })
        if (support.supported) {
          return {
            mode: 'hardware',
            codec,
          }
        }
      } catch {
        // Continue to next candidate
      }
    }
  }

  // 2. Check CPU Software Fallback
  for (const codec of candidateCodecs) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec,
        width,
        height,
        bitrate: 8_000_000,
        framerate: fps,
        hardwareAcceleration: 'prefer-software',
      })
      if (support.supported) {
        return {
          mode: 'software',
          codec,
        }
      }
    } catch {
      // Continue to next candidate
    }
  }

  return {
    mode: 'unsupported',
    codec: '',
    error: 'No compatible H.264 video encoder configuration found.',
  }
}
