import type { PropsWithChildren } from 'react'
import { Film } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { WorkspaceDialog } from '@/components/ui/workspace-dialog'
import { useExportStore } from '../state/useExportStore.ts'
import { ExportSettingsForm } from './ExportSettingsForm.tsx'
import { ExportProgress } from './ExportProgress.tsx'
import { ExportCompleted } from './ExportCompleted.tsx'
import { ExportFailed } from './ExportFailed.tsx'
import type { Clip, Media, Track } from '../../editor/state/model.ts'

type Props = {
  revision: number
  clipsCount: number
  hasIncompleteAssets: boolean
  projectId?: string
  clips?: Clip[]
  tracks?: Track[]
  media?: Media[]
}

export function ExportDialogProvider({ children }: PropsWithChildren) {
  const open = useExportStore(state => state.isOpen)
  const openModal = useExportStore(state => state.openModal)
  const closeModal = useExportStore(state => state.closeModal)

  return (
    <Dialog.Root open={open} onOpenChange={nextOpen => nextOpen ? openModal() : closeModal()}>
      {children}
    </Dialog.Root>
  )
}

export function ExportModal({
  revision,
  clipsCount,
  hasIncompleteAssets,
  projectId,
  clips,
  tracks,
  media,
}: Props) {
  const activeJob = useExportStore(state => state.activeJob)

  const renderContent = () => {
    switch (activeJob?.status) {
      case 'queued':
      case 'rendering':
        return <ExportProgress job={activeJob} />
      case 'completed':
        return <ExportCompleted job={activeJob} />
      case 'failed':
      case 'cancelled':
        return <ExportFailed job={activeJob} />
      default:
        return (
          <ExportSettingsForm
            revision={revision}
            clipsCount={clipsCount}
            hasIncompleteAssets={hasIncompleteAssets}
            projectId={projectId}
            clips={clips}
            tracks={tracks}
            media={media}
          />
        )
    }
  }

  return (
    <WorkspaceDialog
      title="Export Video"
      description="Configure a video export, or check the status of the current export."
      icon={<Film size={18} />}
    >
      {renderContent()}
    </WorkspaceDialog>
  )
}
