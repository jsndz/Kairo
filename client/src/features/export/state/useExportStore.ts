import { create } from 'zustand'
import {
  DEFAULT_EXPORT_SETTINGS,
  type AccelerationMode,
  type CompositorBackend,
  type ExportJob,
  type ExportSettings,
  type GpuPreference,
} from '../domain/types.ts'
import { exportApi } from '../api/client.ts'
import { detectVideoAcceleration, detectWebGL2Hardware, detectWebGPUStatus, isLinuxBrowser, type WebGPUStatus } from '../engine/hardware.ts'
import { runClientExport } from '../engine/clientExporter.ts'
import type { Clip, Media, Track } from '../../editor/state/model.ts'

const SESSION_KEY = 'kairo_active_export_id'
const GPU_PREF_KEY = 'kairo.useGpu'
const GPU_BACKEND_KEY = 'kairo.gpuPreference'

function loadUseGpu(): boolean {
  return false
}

function loadGpuPreference(): GpuPreference {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(GPU_BACKEND_KEY) : null
    return raw === 'webgpu' || raw === 'webgl2' ? raw : 'auto'
  } catch {
    return 'auto'
  }
}

type PreflightCheck = {
  valid: boolean
  warning: string | null
}

type ExportState = {
  isOpen: boolean
  settings: ExportSettings
  activeJob: ExportJob | null
  isSubmitting: boolean
  error: string | null
  pollingTimer: number | null
  accelerationMode: AccelerationMode
  webgpuAvailable: boolean
  webgl2Available: boolean
  compositorBackend: CompositorBackend
  webgpuReason: string | null
  useGpu: boolean
  gpuPreference: GpuPreference
  cachedClips: Clip[]
  cachedTracks: Track[]
  cachedMedia: Media[]

  // Actions
  openModal: () => void
  closeModal: () => void
  updateSettings: (partial: Partial<ExportSettings>) => void
  setUseGpu: (enabled: boolean) => void
  setGpuPreference: (pref: GpuPreference) => void
  probeHardware: () => Promise<void>
  setTimelineContext: (clips: Clip[], tracks: Track[], media: Media[]) => void
  startExport: (params: {
    revision: number
    clipsCount: number
    hasIncompleteAssets: boolean
    projectId?: string
    clips?: Clip[]
    tracks?: Track[]
    media?: Media[]
  }) => Promise<boolean>
  cancelExport: () => Promise<void>
  retryExport: () => Promise<void>
  dismissJob: () => void
  checkPreflight: (clipsCount: number, hasIncompleteAssets: boolean) => PreflightCheck
}

let clientAbortController: AbortController | null = null

export const useExportStore = create<ExportState>((set, get) => {
  // Start polling an active server job
  const startPolling = (jobId: string) => {
    const currentTimer = get().pollingTimer
    if (currentTimer) window.clearInterval(currentTimer)

    const poll = async () => {
      try {
        const job = await exportApi.getExport(jobId)
        set({ activeJob: job })

        if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
          const t = get().pollingTimer
          if (t) window.clearInterval(t)
          set({ pollingTimer: null })
          if (job.status === 'completed') {
            sessionStorage.removeItem(SESSION_KEY)
          }
        }
      } catch (err) {
        console.error('Failed to poll export job status:', err)
      }
    }

    void poll()
    const timer = window.setInterval(poll, 1500)
    set({ pollingTimer: timer })
  }

  // Restore session job on load
  const savedJobId = typeof window !== 'undefined' ? sessionStorage.getItem(SESSION_KEY) : null
  if (savedJobId) {
    void (async () => {
      try {
        const job = await exportApi.getExport(savedJobId)
        set({ activeJob: job })
        if (job.status === 'queued' || job.status === 'rendering') {
          startPolling(savedJobId)
        } else {
          sessionStorage.removeItem(SESSION_KEY)
        }
      } catch {
        sessionStorage.removeItem(SESSION_KEY)
      }
    })()
  }

  return {
    isOpen: false,
    settings: { ...DEFAULT_EXPORT_SETTINGS },
    activeJob: null,
    isSubmitting: false,
    error: null,
    pollingTimer: null,
    accelerationMode: 'checking',
    webgpuAvailable: false,
    webgl2Available: false,
    compositorBackend: 'canvas2d',
    webgpuReason: null,
    useGpu: loadUseGpu(),
    gpuPreference: loadGpuPreference(),
    cachedClips: [],
    cachedTracks: [],
    cachedMedia: [],

    openModal: () => {
      set({ isOpen: true, error: null })
      void get().probeHardware()
    },

    closeModal: () => set({ isOpen: false }),

    setTimelineContext: (clips, tracks, media) => {
      set({ cachedClips: clips, cachedTracks: tracks, cachedMedia: media })
    },

    setUseGpu: enabled => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(GPU_PREF_KEY, String(enabled))
        }
      } catch {
        /* Ignore storage errors. */
      }
      set({ useGpu: enabled })
      void get().probeHardware()
    },

    setGpuPreference: pref => {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(GPU_BACKEND_KEY, pref)
        }
      } catch {
        /* Ignore storage errors. */
      }
      set({ gpuPreference: pref })
      void get().probeHardware()
    },

    probeHardware: async () => {
      try {
        const allowGpu = get().useGpu
        const pref = get().gpuPreference
        const [res, webgpu] = await Promise.all([
          detectVideoAcceleration(1920, 1080, 30, allowGpu),
          allowGpu && pref !== 'webgl2' ? detectWebGPUStatus() : Promise.resolve<WebGPUStatus>({ available: false }),
        ])
        const hasWebGL2 = allowGpu && pref !== 'webgpu' ? detectWebGL2Hardware() : false
        const preferWebGL2First = isLinuxBrowser()
        const compositorBackend: CompositorBackend = !allowGpu
          ? 'canvas2d'
          : pref === 'webgpu'
            ? webgpu.available
              ? 'webgpu'
              : 'canvas2d'
            : pref === 'webgl2'
              ? hasWebGL2
                ? 'webgl2'
                : 'canvas2d'
              : preferWebGL2First
                ? hasWebGL2
                  ? 'webgl2'
                  : webgpu.available
                    ? 'webgpu'
                    : 'canvas2d'
                : webgpu.available
                  ? 'webgpu'
                  : hasWebGL2
                    ? 'webgl2'
                    : 'canvas2d'
        set({
          accelerationMode: res.mode,
          webgpuAvailable: webgpu.available,
          webgl2Available: hasWebGL2,
          compositorBackend,
          webgpuReason: webgpu.reason ?? null,
        })
      } catch {
        set({
          accelerationMode: 'unsupported',
          webgpuAvailable: false,
          webgl2Available: false,
          compositorBackend: 'canvas2d',
          webgpuReason: null,
        })
      }
    },

    updateSettings: partial =>
      set(state => ({
        settings: { ...state.settings, ...partial },
      })),

    checkPreflight: (clipsCount: number, hasIncompleteAssets: boolean): PreflightCheck => {
      if (clipsCount === 0) {
        return {
          valid: false,
          warning: 'Timeline is empty. Add at least one clip to export.',
        }
      }
      if (hasIncompleteAssets) {
        return {
          valid: false,
          warning: 'Some media files are still uploading. Please wait for uploads to complete.',
        }
      }
      return { valid: true, warning: null }
    },

    startExport: async ({
      revision,
      clipsCount,
      hasIncompleteAssets,
      projectId,
      clips,
      tracks,
      media,
    }) => {
      const { checkPreflight, settings } = get()
      const preflight = checkPreflight(clipsCount, hasIncompleteAssets)
      if (!preflight.valid) {
        set({ error: preflight.warning })
        return false
      }

      set({ isSubmitting: true, error: null })

      let filename = settings.filename.trim()
      if (!filename) filename = 'export.mp4'
      if (!filename.toLowerCase().endsWith('.mp4')) filename += '.mp4'

      // --- LOCAL IN-BROWSER EXPORT ---
      if (settings.method === 'local') {
        const finalClips = clips || get().cachedClips
        const finalTracks = tracks || get().cachedTracks
        const finalMedia = media || get().cachedMedia

        clientAbortController = new AbortController()

        const localJobId = 'client_' + Math.random().toString(36).substring(2, 10)
        const localJob: ExportJob = {
          id: localJobId,
          requestId: 'req_' + localJobId,
          projectId: '',
          revision,
          status: 'rendering',
          progress: 0,
          attempts: 1,
          outputKey: filename,
          createdAt: new Date().toISOString(),
          startedAt: new Date().toISOString(),
          accelerationMode: get().accelerationMode,
          compositorBackend: get().compositorBackend,
          stageMessage: 'Starting local browser render…',
        }

        set({ activeJob: localJob, isSubmitting: false })

        try {
          const result = await runClientExport({
            settings: { ...settings, filename },
            clips: finalClips,
            tracks: finalTracks,
            media: finalMedia,
            useGpu: get().useGpu,
            gpuPreference: get().gpuPreference,
            signal: clientAbortController.signal,
            onProgress: progress => {
              const currentJob = get().activeJob
              if (!currentJob || currentJob.id !== localJobId) return
              const backendLabel =
                progress.compositorBackend === 'webgpu'
                  ? 'WebGPU'
                  : progress.compositorBackend === 'webgl2'
                    ? 'WebGL2 GPU'
                    : '2D CPU'
              const backendTag =
                progress.stage === 'rendering'
                  ? ` (${backendLabel} · ${progress.encoderMode === 'hardware' ? 'HW Encode' : 'SW Encode'})`
                  : ''
              set({
                activeJob: {
                  ...currentJob,
                  progress: progress.percent,
                  compositorBackend: progress.compositorBackend ?? currentJob.compositorBackend,
                  stageMessage:
                    progress.stage === 'audio'
                      ? 'Mixing timeline audio tracks…'
                      : progress.stage === 'rendering'
                        ? `Rendering frame ${progress.frame} of ${progress.totalFrames}${backendTag}…`
                        : progress.stage === 'muxing'
                          ? 'Finalizing MP4 container…'
                          : 'Preparing…',
                },
              })
            },
          })

          set(state => {
            if (!state.activeJob || state.activeJob.id !== localJobId) return state
            return {
              activeJob: {
                ...state.activeJob,
                status: 'completed',
                progress: 100,
                blobUrl: result.blobUrl,
                endedAt: new Date().toISOString(),
                stageMessage: 'Completed',
              },
            }
          })
          return true
        } catch (err: unknown) {
          if (clientAbortController?.signal.aborted) {
            set(state => ({
              activeJob: state.activeJob
                ? { ...state.activeJob, status: 'cancelled', error: 'Export was cancelled.' }
                : null,
            }))
            return false
          }
          const msg = err instanceof Error ? err.message : 'Local browser export failed.'
          set(state => ({
            error: msg,
            activeJob: state.activeJob
              ? { ...state.activeJob, status: 'failed', error: msg }
              : null,
          }))
          return false
        }
      }

      // --- SERVER RENDERING ---
      try {
        const requestId = 'req_' + Math.random().toString(36).substring(2, 12) + '_' + Date.now()
        const job = await exportApi.createExport({
          requestId,
          revision,
          settings: { ...settings, filename },
          projectId: projectId || '',
        })

        sessionStorage.setItem(SESSION_KEY, job.id)
        set({ activeJob: job, isSubmitting: false })
        startPolling(job.id)
        return true
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Export submission failed.'
        set({ error: msg, isSubmitting: false })
        return false
      }
    },

    cancelExport: async () => {
      const job = get().activeJob
      if (!job) return

      if (job.id.startsWith('client_')) {
        if (clientAbortController) {
          clientAbortController.abort()
          clientAbortController = null
        }
        set({
          activeJob: {
            ...job,
            status: 'cancelled',
            error: 'Export was cancelled by user.',
          },
        })
        return
      }

      try {
        const updated = await exportApi.cancelExport(job.id)
        const t = get().pollingTimer
        if (t) window.clearInterval(t)
        sessionStorage.removeItem(SESSION_KEY)
        set({ activeJob: updated, pollingTimer: null })
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to cancel export.'
        set({ error: msg })
      }
    },

    retryExport: async () => {
      const job = get().activeJob
      if (!job) return

      if (job.id.startsWith('client_')) {
        set({ activeJob: null, error: null })
        return
      }

      set({ isSubmitting: true, error: null })
      try {
        const updated = await exportApi.retryExport(job.id)
        sessionStorage.setItem(SESSION_KEY, updated.id)
        set({ activeJob: updated, isSubmitting: false })
        startPolling(updated.id)
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Failed to retry export.'
        set({ error: msg, isSubmitting: false })
      }
    },

    dismissJob: () => {
      const t = get().pollingTimer
      if (t) window.clearInterval(t)
      sessionStorage.removeItem(SESSION_KEY)
      const current = get().activeJob
      if (current?.blobUrl) {
        URL.revokeObjectURL(current.blobUrl)
      }
      set({ activeJob: null, pollingTimer: null, error: null })
    },
  }
})
