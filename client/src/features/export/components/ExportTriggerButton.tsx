import { Film, Loader2 } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { Button } from '@/components/ui/button'
import { useExportStore } from '../state/useExportStore.ts'

export function ExportTriggerButton() {
  const activeJob = useExportStore(state => state.activeJob)

  const isRendering = activeJob && (activeJob.status === 'rendering' || activeJob.status === 'queued')
  const progressPercent = activeJob ? Math.round(activeJob.progress) : 0

  return (
    <Dialog.Trigger asChild>
      <Button
        variant={isRendering ? 'outline' : 'default'}
        className="gap-2"
        aria-label="Open video export dialog"
      >
        {isRendering ? (
          <>
            <Loader2 size={15} className="text-accent-twilight motion-safe:animate-spin" />
            <span className="font-mono text-xs">
              {activeJob.status === 'queued' ? 'Queued' : `${progressPercent}%`}
            </span>
          </>
        ) : (
          <>
            <Film size={15} />
            <span>Export Video</span>
          </>
        )}
      </Button>
    </Dialog.Trigger>
  )
}
