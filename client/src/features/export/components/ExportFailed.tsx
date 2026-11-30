import { AlertTriangle, RefreshCw, Settings2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useExportStore } from '../state/useExportStore.ts'
import type { ExportJob } from '../domain/types.ts'

type Props = {
  job: ExportJob
}

export function ExportFailed({ job }: Props) {
  const retryExport = useExportStore(state => state.retryExport)
  const dismissJob = useExportStore(state => state.dismissJob)
  const isSubmitting = useExportStore(state => state.isSubmitting)

  return (
    <div className="flex flex-col items-center text-center py-4 gap-6">
      {/* Alert Icon */}
      <div className="flex items-center justify-center w-16 h-16 rounded-full bg-destructive/15 border border-destructive/30 text-destructive">
        <AlertTriangle size={36} />
      </div>

      {/* Title & Reason */}
      <div className="flex flex-col gap-1.5 max-w-sm">
        <h3 className="text-base font-semibold text-foreground">Export Failed</h3>
        <p className="text-xs text-body leading-relaxed">
          The render was interrupted or could not be completed.
        </p>
        {job.error && (
          <div className="mt-2 p-2.5 bg-canvas border border-hairline rounded-sm text-xs font-mono text-destructive text-left overflow-x-auto max-h-24">
            {job.error}
          </div>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-col gap-2.5 w-full max-w-md pt-2">
        <Button
          onClick={() => void retryExport()}
          disabled={isSubmitting}
          className="w-full font-medium"
        >
          <RefreshCw size={15} className={`mr-1.5 ${isSubmitting ? 'animate-spin' : ''}`} />
          {isSubmitting ? 'Retrying…' : 'Retry Export'}
        </Button>

        <Button
          variant="outline"
          size="sm"
          onClick={dismissJob}
          className="border-canvas-mid text-body hover:bg-canvas-soft"
        >
          <Settings2 size={14} className="mr-1.5" /> Adjust Export Settings
        </Button>
      </div>
    </div>
  )
}
