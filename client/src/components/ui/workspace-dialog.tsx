import type { PropsWithChildren, ReactNode } from 'react'
import { X } from 'lucide-react'
import { Dialog } from 'radix-ui'
import { Button } from './button'

type WorkspaceDialogProps = PropsWithChildren<{
  title: string
  description: string
  icon: ReactNode
}>

export function WorkspaceDialog({ title, description, icon, children }: WorkspaceDialogProps) {
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-canvas/70 backdrop-blur-xs motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200" />
      <Dialog.Content
        className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-sm border border-canvas-mid bg-canvas-card motion-safe:animate-in motion-safe:fade-in motion-safe:duration-200"
      >
        <div className="flex shrink-0 items-center justify-between border-b border-hairline bg-canvas-soft px-4 py-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-sm border border-accent-twilight/20 bg-accent-twilight/10 text-accent-twilight" aria-hidden="true">
              {icon}
            </span>
            <Dialog.Title className="text-sm font-semibold text-foreground">{title}</Dialog.Title>
            <Dialog.Description className="sr-only">{description}</Dialog.Description>
          </div>
          <Dialog.Close asChild>
            <Button variant="ghost" size="icon" aria-label="Close dialog"><X /></Button>
          </Dialog.Close>
        </div>
        <div className="min-h-0 overflow-y-auto p-4 sm:p-6">{children}</div>
      </Dialog.Content>
    </Dialog.Portal>
  )
}
