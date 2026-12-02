import type { PropsWithChildren } from 'react'
import { Dialog } from 'radix-ui'
import { useExportStore } from '../state/useExportStore.ts'

export function ExportDialogProvider({ children }: PropsWithChildren) {
  const open = useExportStore(state => state.isOpen)
  const openModal = useExportStore(state => state.openModal)
  const closeModal = useExportStore(state => state.closeModal)

  return (
    <Dialog.Root open={open} onOpenChange={nextOpen => (nextOpen ? openModal() : closeModal())}>
      {children}
    </Dialog.Root>
  )
}
