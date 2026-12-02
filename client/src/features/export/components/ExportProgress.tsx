import { Loader2, X, Clock, Info, Zap, Cpu } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useExportStore } from '../state/useExportStore.ts'
import type { ExportJob } from '../domain/types.ts'

type Props = {
  job: ExportJob
}

export function ExportProgress({ job }: Props) {
  const cancelExport = useExportStore(state => state.cancelExport)
  const isClient = job.id.startsWith('client_')
  const isQueued = job.status === 'queued'
  const progressPercent = Math.min(100, Math.max(0, Math.round(job.progress)))

  return (
    <div className="flex flex-col items-center text-center py-4 gap-6">
      {/* Icon / Loader */}
      <div
        className={`relative flex items-center justify-center w-16 h-16 rounded-full border ${
          isClient
            ? 'bg-accent-breeze/15 border-accent-breeze/30'
            : 'bg-accent-twilight/15 border-accent-twilight/30'
        }`}
      >
        {isQueued ? (
          <Clock size={32} className="text-accent-twilight animate-pulse" />
        ) : isClient && job.accelerationMode === 'hardware' ? (
          <Zap size={32} className="text-accent-breeze animate-pulse" />
        ) : isClient && job.accelerationMode === 'software' ? (
          <Cpu size={32} className="text-accent-sunset-soft animate-pulse" />
        ) : (
          <Loader2
            size={32}
            className={`${isClient ? 'text-accent-breeze' : 'text-accent-twilight'} animate-spin`}
          />
        )}
      </div>

      {/* Status Information */}
      <div className="flex flex-col gap-1.5 max-w-sm">
        <h3 className="text-base font-semibold text-foreground">
          {isQueued
            ? 'Waiting in Server Queue…'
            : isClient
              ? job.stageMessage || 'Rendering Video in Browser…'
              : 'Rendering Video…'}
        </h3>
        <p className="text-xs text-body leading-relaxed">
          {isQueued
            ? 'Your job is registered and will begin processing sequentially on the server.'
            : isClient
              ? (() => {
                  const compLabel =
                    job.compositorBackend === 'webgpu'
                      ? 'WebGPU (GPU)'
                      : job.compositorBackend === 'webgl2'
                        ? 'WebGL2 (GPU)'
                        : '2D Canvas (CPU)'
                  const encLabel =
                    job.accelerationMode === 'hardware' ? 'Hardware GPU' : 'Software CPU'
                  return `Compositing with ${compLabel} and encoding H.264 with ${encLabel} (WebCodecs).`
                })()
              : 'Compositing video tracks, mixing audio, and encoding H.264 / AAC MP4.'}
        </p>
      </div>

      {/* Progress Bar */}
      <div className="w-full max-w-md flex flex-col gap-2">
        <div className="w-full h-2 bg-canvas-soft rounded-full overflow-hidden border border-canvas-mid">
          <div
            className={`h-full transition-all duration-300 ease-out ${
              isClient
                ? 'bg-accent-breeze'
                : 'bg-accent-twilight'
            }`}
            style={{ width: `${isQueued ? 5 : Math.max(5, progressPercent)}%` }}
          />
        </div>
        <div className="flex justify-between text-xs text-body-mid font-mono">
          <span>{isQueued ? 'Queued' : isClient ? 'Local Processing' : 'Cloud Rendering'}</span>
          <span>{isQueued ? '0%' : `${progressPercent}%`}</span>
        </div>
      </div>

      {/* Info Tip */}
      <div className="flex items-center gap-2 p-3 bg-canvas border border-hairline rounded-sm text-xs text-body max-w-md text-left">
        <Info size={16} className="text-accent-breeze shrink-0" />
        <span>
          {isClient
            ? 'Rendering directly inside this browser tab. Keep this tab active to allow high-speed hardware processing.'
            : 'You can safely close this dialog. Rendering continues on the server and you can monitor progress from the header.'}
        </span>
      </div>

      {/* Cancel Action */}
      <div className="pt-1">
        <Button
          variant="outline"
          size="sm"
          onClick={() => void cancelExport()}
          className="border-hairline text-body hover:text-destructive hover:border-destructive/40 hover:bg-destructive/10 text-xs"
        >
          <X size={14} className="mr-1.5" /> Cancel Export
        </Button>
      </div>
    </div>
  )
}
